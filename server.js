const express    = require('express');
const multer     = require('multer');
const cors       = require('cors');
const { execFile } = require('child_process');
const crypto     = require('crypto');
const path       = require('path');
const fs         = require('fs');
const os         = require('os');
const mongoose   = require('mongoose');
const jwt        = require('jsonwebtoken');
const { OAuth2Client } = require('google-auth-library');
const cloudinary = require('cloudinary').v2;

const app  = express();
const PORT = process.env.PORT || 3000;

// ===== ENV =====
const MONGODB_URI            = process.env.MONGODB_URI;
// ห้ามใช้ค่า default ที่เดาได้ — ถ้าไม่ได้ตั้ง JWT_SECRET จะสุ่มใหม่ทุกครั้งที่ server start
// (ผู้ใช้ต้อง login ใหม่หลัง restart) แทนที่จะให้ใครก็ปลอม token admin ได้
let JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET === 'changeme_please' || JWT_SECRET.length < 16) {
  JWT_SECRET = crypto.randomBytes(48).toString('hex');
  console.warn('[SECURITY] JWT_SECRET ไม่ได้ตั้งหรือสั้นเกินไป — ใช้ค่าสุ่มชั่วคราว กรุณาตั้ง JWT_SECRET ใน Railway Variables');
}
// ใช้ลงลายเซ็นผล slice เพื่อให้ server ตรวจราคาได้ว่าไม่ถูกแก้จากฝั่ง browser
const SLICE_SECRET = process.env.SLICE_SECRET || JWT_SECRET;
const GOOGLE_CLIENT_ID       = process.env.GOOGLE_CLIENT_ID;
const CLOUDINARY_CLOUD_NAME  = process.env.CLOUDINARY_CLOUD_NAME;
const CLOUDINARY_API_KEY     = process.env.CLOUDINARY_API_KEY;
const CLOUDINARY_API_SECRET  = process.env.CLOUDINARY_API_SECRET;

// ===== CLOUDINARY =====
if (CLOUDINARY_CLOUD_NAME && CLOUDINARY_API_KEY && CLOUDINARY_API_SECRET) {
  cloudinary.config({
    cloud_name: CLOUDINARY_CLOUD_NAME,
    api_key:    CLOUDINARY_API_KEY,
    api_secret: CLOUDINARY_API_SECRET,
  });
  console.log('[Cloudinary] configured');
} else {
  console.warn('[Cloudinary] not configured — file upload disabled');
}

// ===== CORS =====
// ตั้ง ALLOWED_ORIGIN=https://print3dhub.net,https://www.print3dhub.net เพื่อจำกัดโดเมน (ค่าเริ่มต้น = ทุกโดเมน เหมือนเดิม)
// ค่าเริ่มต้น: รับเฉพาะเว็บของเราเอง (เดิม '*' = ทุกเว็บเรียก API นี้ได้) — ตั้ง ALLOWED_ORIGIN='*' ถ้าต้องการแบบเดิม
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGIN || 'https://print3dhub.net,https://www.print3dhub.net,http://localhost:8765').split(',').map(s => s.trim()).filter(Boolean);
app.use(cors({
  origin: ALLOWED_ORIGINS.includes('*') ? '*' : ALLOWED_ORIGINS,
  methods: ['GET','POST','PUT','DELETE','OPTIONS'],
}));
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  // API ตอบเป็น JSON อย่างเดียว ไม่ต้องรันสคริปต์หรือถูกฝังในเว็บอื่น
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  next();
});
app.use(express.json({ limit: '200kb' }));

// ===== RATE LIMIT (in-memory, ไม่ต้องติดตั้ง package เพิ่ม) =====
function rateLimit({ windowMs, max, message }) {
  const hits = new Map();
  setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (v.reset < now) hits.delete(k); }, windowMs).unref();
  return (req, res, next) => {
    const key = (req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
    const now = Date.now();
    let h = hits.get(key);
    if (!h || h.reset < now) { h = { n: 0, reset: now + windowMs }; hits.set(key, h); }
    if (++h.n > max) return res.status(429).json({ error: message || 'ส่งคำขอถี่เกินไป กรุณารอสักครู่' });
    next();
  };
}
const sliceLimiter  = rateLimit({ windowMs: 10 * 60 * 1000, max: 40 });
const uploadLimiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 60 });
const authLimiter   = rateLimit({ windowMs: 15 * 60 * 1000, max: 30 });
const orderLimiter  = rateLimit({ windowMs: 60 * 60 * 1000, max: 30 });

// ===== HELPERS =====
const str = (v, max = 500) => (v === undefined || v === null) ? undefined : String(v).slice(0, max);
const num = (v, min, max, def) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def; };
const isObjectId = id => mongoose.Types.ObjectId.isValid(id);
const ORDER_STATUSES = ['pending','confirmed','printing','qc','shipped','done','cancelled'];
const SHIPPING_FEE   = 50; // จัดส่งไปรษณีย์ไทยอย่างเดียว — ต้องตรงกับ #o-ship ใน index.html

// ===== MONGODB =====
if (MONGODB_URI) {
  mongoose.connect(MONGODB_URI)
    .then(() => console.log('[DB] MongoDB connected'))
    .catch(e => console.error('[DB] Error:', e.message));
} else {
  console.warn('[DB] MONGODB_URI not set — auth disabled');
}

// ===== SCHEMAS =====
const userSchema = new mongoose.Schema({
  googleId:  { type: String, unique: true, sparse: true },
  email:     { type: String, unique: true, sparse: true },
  name:      String,
  phone:     { type: String, default: '' },
  picture:   String,
  role:      { type: String, default: 'user' },
  addresses: [{ label: String, name: String, phone: String, addr: String }],
  createdAt: { type: Date, default: Date.now },
});

const orderSchema = new mongoose.Schema({
  userId:   { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  orderId:  String,
  files:    String,
  fileUrls: [{ name: String, url: String }],  // เพิ่ม field นี้
  perFileDetails: [{ name: String, url: String, qty: Number, tech: String, material: String, color: String, infill: Number, layer: String, price: Number, size: String, weight_g: Number, print_time_hrs: Number }], // settings แยกตามไฟล์
  slipUrl:  String,   // URL สลิปการโอนเงิน
  slipUploadedAt: Date, // เวลาที่ส่งสลิป
  shipping: { type: Number, default: 0 },  // ค่าส่ง
  shippingMethod: String,                   // วิธีจัดส่ง
  trackingNumber: String,                   // เลขพัสดุ
  tech:     String,
  material: String,
  color:    String,
  size:     String,
  qty:      Number,
  price:    Number,
  infill:   Number,
  layer:    String,
  note:     String,
  coupon:   String,
  discount: { type: Number, default: 0 },
  expectedPrice: Number,       // ราคาที่ server คำนวณเอง
  priceVerified: Boolean,      // true = ราคาที่ลูกค้าส่งมาตรงกับที่ server คำนวณ
  status:   { type: String, default: 'pending' },
  deletedAt: { type: Date, default: null },   // ถังขยะ: มีค่า = ถูกลบชั่วคราว
  deletedBy: String,
  name:     String,
  phone:    String,
  addr:     String,
  createdAt:{ type: Date, default: Date.now },
});

const quoteSchema = new mongoose.Schema({
  userId:   { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  quoteId:  String,
  files:    String,
  tech:     String,
  material: String,
  size:     String,
  qty:      Number,
  price:    Number,
  status:   { type: String, default: 'draft' },
  createdAt:{ type: Date, default: Date.now },
});

const User  = mongoose.model('User',  userSchema);
const Order = mongoose.model('Order', orderSchema);
const Quote = mongoose.model('Quote', quoteSchema);

// ===== AUTH MIDDLEWARE =====
function auth(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'No token' });
  try { req.user = jwt.verify(token, JWT_SECRET); next(); }
  catch { res.status(401).json({ error: 'Invalid token' }); }
}

// เช็กสิทธิ์ admin จากฐานข้อมูลทุกครั้ง (ไม่เชื่อ role ใน token อย่างเดียว — ถ้าถอดสิทธิ์แล้วมีผลทันที)
async function adminOnly(req, res, next) {
  try {
    if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
    const u = await User.findById(req.user.id).select('role').lean();
    if (!u || u.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
    next();
  } catch { res.status(403).json({ error: 'Admin only' }); }
}

// ===== GOOGLE LOGIN =====
const googleClient = GOOGLE_CLIENT_ID ? new OAuth2Client(GOOGLE_CLIENT_ID) : null;

app.post('/auth/google', authLimiter, async (req, res) => {
  if (!googleClient) return res.status(503).json({ error: 'Google auth not configured' });
  const { credential } = req.body;
  if (!credential) return res.status(400).json({ error: 'No credential' });
  try {
    const ticket  = await googleClient.verifyIdToken({ idToken: credential, audience: GOOGLE_CLIENT_ID });
    const { sub: googleId, email, name, picture } = ticket.getPayload();

    let user = await User.findOne({ googleId }) || await User.findOne({ email });
    if (!user) {
      user = await User.create({ googleId, email, name, picture });
    } else {
      user.googleId = googleId; user.name = name; user.picture = picture;
      await user.save();
    }

    const token = jwt.sign(
      { id: user._id, email: user.email, name: user.name, role: user.role, picture: user.picture },
      JWT_SECRET, { expiresIn: '30d' }
    );
    res.json({ token, user: { id: user._id, email: user.email, name: user.name, role: user.role, picture: user.picture, phone: user.phone } });
  } catch (e) {
    console.error('[Auth] Google error:', e.message);
    res.status(401).json({ error: 'Invalid Google token' });
  }
});

// GET /auth/me
app.get('/auth/me', auth, async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('-__v');
    if (!user) return res.status(404).json({ error: 'Not found' });
    res.json(user);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// PUT /user/profile
app.put('/user/profile', auth, async (req, res) => {
  try {
    const user = await User.findByIdAndUpdate(req.user.id, { name: str(req.body.name, 100), phone: str(req.body.phone, 20) }, { new: true }).select('-__v');
    res.json(user);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ===== ADDRESSES =====
app.get('/user/addresses', auth, async (req, res) => {
  try { const u = await User.findById(req.user.id); res.json(u.addresses || []); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/user/addresses', auth, async (req, res) => {
  try {
    const u = await User.findById(req.user.id);
    if (u.addresses.length >= 20) return res.status(400).json({ error: 'บันทึกที่อยู่ได้สูงสุด 20 รายการ' });
    const b = req.body || {};
    u.addresses.push({ label: str(b.label, 50), name: str(b.name, 100), phone: str(b.phone, 20), addr: str(b.addr, 500) });
    await u.save(); res.json(u.addresses);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete('/user/addresses/:idx', auth, async (req, res) => {
  try {
    const u = await User.findById(req.user.id);
    u.addresses.splice(parseInt(req.params.idx), 1); await u.save(); res.json(u.addresses);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ===== ORDERS =====
// ===== SLICE TOKEN — ลายเซ็นผล slice ให้ตรวจราคาฝั่ง server ได้ =====
function signSlice(weight_g, print_time_hrs) {
  const payload = Buffer.from(JSON.stringify({ w: weight_g, h: print_time_hrs, t: Date.now() })).toString('base64url');
  const sig = crypto.createHmac('sha256', SLICE_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}
function verifySlice(token) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expect = crypto.createHmac('sha256', SLICE_SECRET).update(payload).digest('base64url');
  if (sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
  try {
    const d = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (Date.now() - d.t > 7 * 24 * 3600 * 1000) return null; // หมดอายุ 7 วัน
    return { weight_g: d.w, print_time_hrs: d.h };
  } catch { return null; }
}

async function getAdminSettings() {
  const doc = await Settings.findOne({ key: 'adminSettings' });
  const s = (doc && doc.value) || {};
  return {
    timeRate: (s.timeRate && s.timeRate >= 30) ? s.timeRate : 40,
    mats: {
      PLA: 1.5, PETG: 1.8, ASA: 2.2, TPU: 2.5, Standard: 3.5, 'H-Clear': 4.5, 'ABS-Like': 5.0, Tough: 6.0,
      ...Object.fromEntries(Object.entries({ ...(s.fdmMats || {}), ...(s.slaMats || {}) }).map(([k, v]) => [k, Number(v && v.rate)])),
    },
  };
}

async function getCoupons() {
  const doc = await Settings.findOne({ key: 'coupons' });
  return Array.isArray(doc && doc.value) ? doc.value : [];
}
function couponDiscount(c, subtotal) {
  if (!c) return 0;
  return c.type === 'percent' ? Math.round(subtotal * c.val / 100) : Math.min(c.val, subtotal);
}

app.post('/orders', auth, orderLimiter, async (req, res) => {
  try {
    const b = req.body || {};
    const items = Array.isArray(b.perFileDetails) ? b.perFileDetails.slice(0, 50) : [];
    const settings = await getAdminSettings();

    // คำนวณราคาใหม่ฝั่ง server จากผล slice ที่มีลายเซ็น
    let serverSubtotal = 0, allVerified = items.length > 0;
    const perFileDetails = items.map(f => {
      const qty = Math.round(num(f.qty, 1, 999, 1));
      const sr = verifySlice(f.sliceToken);
      const rate = settings.mats[f.material];
      if (sr && rate) serverSubtotal += Math.round(sr.weight_g * rate + sr.print_time_hrs * settings.timeRate) * qty;
      else allVerified = false;
      return {
        name: str(f.name, 200), url: str(f.url, 500), qty, tech: str(f.tech, 10), material: str(f.material, 30),
        color: str(f.color, 30), infill: num(f.infill, 0, 100, 25), layer: str(f.layer, 10), price: num(f.price, 0, 1e7, 0),
        size: str(f.size, 60), weight_g: sr ? sr.weight_g : undefined, print_time_hrs: sr ? sr.print_time_hrs : undefined,
      };
    });

    const shipping = SHIPPING_FEE; // บังคับค่าส่งฝั่ง server (หน้าเว็บเก่าที่ค้างแคชเลือกส่งฟรีไม่ได้)
    let coupon = null, discount = 0;
    if (b.coupon) {
      const code = String(b.coupon).trim().toUpperCase();
      coupon = (await getCoupons()).find(c => c.code === code && c.active !== false) || null;
      discount = couponDiscount(coupon, serverSubtotal || num(b.price, 0, 1e7, 0) - shipping);
    }
    const clientPrice = Math.round(num(b.price, 0, 1e7, 0));
    const expectedPrice = allVerified ? serverSubtotal - discount + shipping : undefined;
    const priceVerified = allVerified ? Math.abs(expectedPrice - clientPrice) <= 1 : false;

    const fileUrls = (Array.isArray(b.fileUrls) ? b.fileUrls.slice(0, 50) : []).map(f => ({ name: str(f && f.name, 200), url: str(f && f.url, 500) }));
    const o = await Order.create({
      userId: req.user.id,
      orderId: str(b.orderId, 40) || 'ORD-' + Date.now(),
      files: str(b.files, 1000), fileUrls, perFileDetails,
      slipUrl: (typeof b.slipUrl === 'string' && b.slipUrl.startsWith('https://res.cloudinary.com/')) ? b.slipUrl : undefined,
      slipUploadedAt: b.slipUrl ? new Date() : undefined,
      shipping, shippingMethod: 'ไปรษณีย์ไทย',
      tech: str(b.tech, 10), material: str(b.material, 30), color: str(b.color, 30), size: str(b.size, 60),
      qty: Math.round(num(b.qty, 1, 9999, 1)), infill: num(b.infill, 0, 100, 25), layer: str(b.layer, 10),
      note: str(b.note, 1000), coupon: coupon ? coupon.code : undefined, discount,
      price: clientPrice, expectedPrice, priceVerified,
      status: 'pending', // ลูกค้าตั้งสถานะเองไม่ได้
      name: str(b.name, 100), phone: str(b.phone, 20), addr: str(b.addr, 1000),
    });
    if (coupon) {
      await Settings.updateOne({ key: 'coupons', 'value.code': coupon.code }, { $inc: { 'value.$.used': 1 } }).catch(() => {});
    }
    // แจ้งเตือน admin ผ่าน LINE
    const warn = priceVerified ? '' : (expectedPrice !== undefined ? `\n⚠️ ราคาไม่ตรง! ระบบคำนวณได้ ฿${expectedPrice}` : '\n⚠️ ตรวจสอบราคาอัตโนมัติไม่ได้ กรุณาเช็คเอง');
    const msg = `🔔 มี Order ใหม่!\n\n📦 เลขที่: ${o.orderId}\n👤 ลูกค้า: ${o.name}\n📞 โทร: ${o.phone}\n📄 ไฟล์: ${o.files}\n💰 ราคา: ฿${o.price}${warn}\n🚚 จัดส่ง: ${o.shippingMethod||'—'}\n\nกรุณายืนยัน order ใน Admin Panel`;
    sendLineNotification(msg);
    res.json(o);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/orders', auth, async (req, res) => {
  try { res.json(await Order.find({ userId: req.user.id, deletedAt: null }).sort({ createdAt: -1 })); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// ===== QUOTES =====
app.post('/quotes', auth, async (req, res) => {
  try {
    const b = req.body || {};
    const q = await Quote.create({
      userId: req.user.id, quoteId: str(b.quoteId, 40) || 'QUO-' + Date.now(), files: str(b.files, 1000),
      tech: str(b.tech, 10), material: str(b.material, 30), size: str(b.size, 60),
      qty: Math.round(num(b.qty, 1, 9999, 1)), price: Math.round(num(b.price, 0, 1e7, 0)), status: 'draft',
    });
    res.json(q);
  }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/quotes', auth, async (req, res) => {
  try { res.json(await Quote.find({ userId: req.user.id }).sort({ createdAt: -1 })); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

const settingsSchema = new mongoose.Schema({
  key:   { type: String, unique: true },
  value: mongoose.Schema.Types.Mixed,
  updatedAt: { type: Date, default: Date.now },
});
const Settings = mongoose.model('Settings', settingsSchema);

// GET /settings/admin — โหลด admin settings (ทุกคนโหลดได้ ไม่ต้อง login)
app.get('/settings/admin', async (req, res) => {
  try {
    const doc = await Settings.findOne({ key: 'adminSettings' });
    res.json(doc ? doc.value : {});
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// PUT /settings/admin — บันทึก admin settings (admin เท่านั้น)
app.put('/settings/admin', auth, adminOnly, async (req, res) => {
  try {
    const doc = await Settings.findOneAndUpdate(
      { key: 'adminSettings' },
      { value: req.body, updatedAt: new Date() },
      { upsert: true, new: true }
    );
    res.json(doc.value);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ===== COUPONS (เก็บใน DB แทน localStorage ของเบราว์เซอร์ admin) =====
app.get('/admin/coupons', auth, adminOnly, async (req, res) => {
  try { res.json(await getCoupons()); } catch (e) { res.status(500).json({ error: e.message }); }
});
app.put('/admin/coupons', auth, adminOnly, async (req, res) => {
  try {
    const list = (Array.isArray(req.body) ? req.body : []).slice(0, 200).map(c => ({
      code: String(c.code || '').trim().toUpperCase().slice(0, 30),
      type: c.type === 'fixed' ? 'fixed' : 'percent',
      val: c.type === 'fixed' ? num(c.val, 0, 100000, 0) : num(c.val, 0, 100, 0),
      used: Math.round(num(c.used, 0, 1e9, 0)),
      active: c.active !== false,
    })).filter(c => c.code && c.val > 0);
    await Settings.findOneAndUpdate({ key: 'coupons' }, { value: list, updatedAt: new Date() }, { upsert: true });
    res.json(list);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
// ลูกค้าตรวจโค้ด — ตอบเฉพาะโค้ดที่ถาม ไม่เปิดเผยรายการโค้ดทั้งหมด
app.post('/coupons/validate', authLimiter, async (req, res) => {
  try {
    const code = String((req.body && req.body.code) || '').trim().toUpperCase();
    const c = (await getCoupons()).find(x => x.code === code && x.active !== false);
    if (!c) return res.status(404).json({ error: 'ไม่พบรหัส Coupon นี้' });
    res.json({ code: c.code, type: c.type, val: c.val });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ===== LINE MESSAGING API =====
const LINE_CHANNEL_TOKEN = process.env.LINE_CHANNEL_TOKEN;
const LINE_ADMIN_USER_ID = process.env.LINE_ADMIN_USER_ID;

async function sendLineNotification(message) {
  if (!LINE_CHANNEL_TOKEN || !LINE_ADMIN_USER_ID) return;
  try {
    const https = require('https');
    const body = JSON.stringify({
      to: LINE_ADMIN_USER_ID,
      messages: [{ type: 'text', text: message }]
    });
    await new Promise((resolve, reject) => {
      const req = https.request({
        hostname: 'api.line.me',
        path: '/v2/bot/message/push',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${LINE_CHANNEL_TOKEN}`,
          'Content-Length': Buffer.byteLength(body)
        }
      }, res => { res.on('data', () => {}); res.on('end', resolve); });
      req.on('error', reject);
      req.write(body);
      req.end();
    });
    console.log('[LINE] Notification sent');
  } catch (e) {
    console.error('[LINE] Error:', e.message);
  }
}

app.get('/admin/orders', auth, adminOnly, async (req, res) => {
  try { res.json(await Order.find({ deletedAt: null }).sort({ createdAt: -1 }).populate('userId','name email phone')); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.put('/admin/orders/:id/status', auth, adminOnly, async (req, res) => {
  if (!ORDER_STATUSES.includes(req.body.status)) return res.status(400).json({ error: 'สถานะไม่ถูกต้อง' });
  if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'id ไม่ถูกต้อง' });
  try { res.json(await Order.findByIdAndUpdate(req.params.id, { status: req.body.status }, { new: true })); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/admin/users', auth, adminOnly, async (req, res) => {
  try { res.json(await User.find().select('-__v').sort({ createdAt: -1 })); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.put('/admin/users/:id/role', auth, adminOnly, async (req, res) => {
  if (!['user','admin'].includes(req.body.role)) return res.status(400).json({ error: 'role ไม่ถูกต้อง' });
  if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'id ไม่ถูกต้อง' });
  try { res.json(await User.findByIdAndUpdate(req.params.id, { role: req.body.role }, { new: true })); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// multer สำหรับ STL/STEP/3MF
const uploadStorage = multer.memoryStorage();
const fileUpload = multer({
  storage: uploadStorage,
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (['.stl','.step','.stp','.3mf','.obj'].includes(ext)) cb(null, true);
    else cb(new Error('ไฟล์ต้องเป็น STL, STEP, 3MF หรือ OBJ เท่านั้น'));
  }
});

// multer แยกสำหรับสลิป (รูปภาพ)
const slipUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (['image/jpeg','image/png','image/webp','image/heic','image/heif'].includes(file.mimetype)) cb(null, true);
    else cb(new Error('ไฟล์ต้องเป็นรูปภาพเท่านั้น'));
  }
});

app.post('/upload-file', auth, uploadLimiter, fileUpload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'ไม่พบไฟล์' });
  if (!CLOUDINARY_CLOUD_NAME) return res.status(503).json({ error: 'Cloudinary not configured' });

  try {
    const result = await new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          resource_type: 'raw',
          folder: 'print3dhub/orders',
          public_id: `${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${req.file.originalname.replace(/[^a-zA-Z0-9._-]/g,'_').slice(-80)}`,
          use_filename: true,
          unique_filename: false,
        },
        (error, result) => { if (error) reject(error); else resolve(result); }
      );
      stream.end(req.file.buffer);
    });

    res.json({
      success: true,
      url: result.secure_url,
      public_id: result.public_id,
      filename: req.file.originalname,
      size: req.file.size,
    });
  } catch (e) {
    console.error('[Upload] Cloudinary error:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// POST /upload-slip-only — อัปโหลดสลิปแล้วคืน URL (ใช้ก่อน save order)
app.post('/upload-slip-only', auth, uploadLimiter, slipUpload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'ไม่พบไฟล์สลิป' });
  if (!CLOUDINARY_CLOUD_NAME) return res.status(503).json({ error: 'Cloudinary not configured' });
  try {
    const result = await new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        { resource_type: 'image', folder: 'print3dhub/slips',
          public_id: `slip_${String(req.body.orderId||Date.now()).replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,60)}_${crypto.randomBytes(4).toString('hex')}` },
        (error, result) => { if (error) reject(error); else resolve(result); }
      );
      stream.end(req.file.buffer);
    });
    res.json({ success: true, url: result.secure_url });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /upload-slip — ลูกค้าส่งสลิปการโอนเงิน
app.post('/upload-slip', auth, uploadLimiter, slipUpload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'ไม่พบไฟล์สลิป' });
  if (!CLOUDINARY_CLOUD_NAME) return res.status(503).json({ error: 'Cloudinary not configured' });
  try {
    const result = await new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        { resource_type: 'image', folder: 'print3dhub/slips',
          public_id: `slip_${String(req.body.orderId||Date.now()).replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,60)}_${crypto.randomBytes(4).toString('hex')}` },
        (error, result) => { if (error) reject(error); else resolve(result); }
      );
      stream.end(req.file.buffer);
    });
    // อัปเดต order ใน MongoDB
    if (req.body.mongoId && isObjectId(req.body.mongoId)) {
      // อัปเดตได้เฉพาะ order ของตัวเอง
      await Order.findOneAndUpdate({ _id: req.body.mongoId, userId: req.user.id }, {
        slipUrl: result.secure_url,
        slipUploadedAt: new Date(),
      });
    }
    res.json({ success: true, url: result.secure_url });
  } catch (e) {
    console.error('[Slip Upload] error:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ===== ถังขยะออเดอร์ =====
// GET /admin/orders/trash — รายการที่ถูกย้ายไปถังขยะ
app.get('/admin/orders/trash', auth, adminOnly, async (req, res) => {
  try { res.json(await Order.find({ deletedAt: { $ne: null } }).sort({ deletedAt: -1 }).populate('userId','name email phone')); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
// DELETE /admin/orders/:id — ย้ายไปถังขยะ (ยังกู้คืนได้)
app.delete('/admin/orders/:id', auth, adminOnly, async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'id ไม่ถูกต้อง' });
  try {
    const o = await Order.findOneAndUpdate({ _id: req.params.id, deletedAt: null }, { deletedAt: new Date(), deletedBy: req.user.email || req.user.id }, { new: true });
    if (!o) return res.status(404).json({ error: 'ไม่พบออเดอร์' });
    res.json(o);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
// POST /admin/orders/:id/restore — กู้คืนจากถังขยะ
app.post('/admin/orders/:id/restore', auth, adminOnly, async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'id ไม่ถูกต้อง' });
  try {
    const o = await Order.findOneAndUpdate({ _id: req.params.id, deletedAt: { $ne: null } }, { deletedAt: null, deletedBy: null }, { new: true });
    if (!o) return res.status(404).json({ error: 'ไม่พบออเดอร์ในถังขยะ' });
    res.json(o);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
// DELETE /admin/orders/:id/permanent — ลบถาวรจาก database (ลบได้เฉพาะที่อยู่ในถังขยะแล้ว)
app.delete('/admin/orders/:id/permanent', auth, adminOnly, async (req, res) => {
  if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'id ไม่ถูกต้อง' });
  try {
    const r = await Order.deleteOne({ _id: req.params.id, deletedAt: { $ne: null } });
    if (!r.deletedCount) return res.status(404).json({ error: 'ลบถาวรได้เฉพาะออเดอร์ที่อยู่ในถังขยะ' });
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// PUT /admin/orders/:id/tracking — Admin ใส่เลขพัสดุ
app.put('/admin/orders/:id/tracking', auth, adminOnly, async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'id ไม่ถูกต้อง' });
    res.json(await Order.findByIdAndUpdate(req.params.id, { trackingNumber: str(req.body.trackingNumber, 60) }, { new: true }));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// PUT /admin/orders/:id/confirm-payment — Admin ยืนยันการชำระเงิน
app.put('/admin/orders/:id/confirm-payment', auth, adminOnly, async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) return res.status(400).json({ error: 'id ไม่ถูกต้อง' });
    res.json(await Order.findByIdAndUpdate(req.params.id, { status: 'confirmed' }, { new: true }));
  } catch (e) { res.status(500).json({ error: e.message }); }
});


// =====================================================================
let sliceRunning = false;
const sliceQueue = [];

function processQueue() {
  if (sliceRunning || sliceQueue.length === 0) return;
  sliceRunning = true;
  const { task, resolve, reject } = sliceQueue.shift();
  console.log(`Queue: running task (${sliceQueue.length} remaining)`);
  task().then(resolve).catch(reject).finally(() => { sliceRunning = false; processQueue(); });
}

function enqueueSlice(task) {
  return new Promise((resolve, reject) => {
    sliceQueue.push({ task, resolve, reject });
    console.log(`Queue: added task (queue size: ${sliceQueue.length})`);
    processQueue();
  });
}

const storage = multer.diskStorage({
  destination: os.tmpdir(),
  filename: (req, file, cb) => { cb(null, `upload-${Date.now()}${path.extname(file.originalname).toLowerCase()}`); }
});

const upload = multer({
  storage,
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (['.stl','.step','.stp','.3mf'].includes(path.extname(file.originalname).toLowerCase())) cb(null, true);
    else cb(new Error('ไฟล์ต้องเป็น STL, STEP หรือ 3MF'));
  }
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok', version: '2.0.0', queue: sliceQueue.length, busy: sliceRunning, db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected' });
});

app.get('/queue', (req, res) => res.json({ queue: sliceQueue.length, busy: sliceRunning }));

app.post('/slice', sliceLimiter, upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'ไม่พบไฟล์' });
  if (sliceQueue.length >= 5) { try { fs.unlinkSync(req.file.path); } catch {} return res.status(503).json({ error: 'Server ยุ่งมาก' }); }
  const { material='PLA', layer='0.16', infill='25', scale_x='1', scale_y='1', scale_z='1', support_material='0' } = req.body;
  try {
    const result = await enqueueSlice(() => runSlice(req.file.path, { material, layer, infill, scale_x, scale_y, scale_z, support_material }));
    res.json(result);
  } catch (err) { res.status(500).json({ error: err.message }); }
  finally { try { fs.unlinkSync(req.file.path); } catch {} }
});

// error handler (เช่น multer ไฟล์ผิดประเภท/ใหญ่เกิน) — ตอบเป็น JSON เสมอ
app.use((err, req, res, next) => {
  const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
  res.status(status).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'ไฟล์ใหญ่เกินกำหนด' : (err.message || 'คำขอไม่ถูกต้อง') });
});

async function runSlice(inputFile, { layer, infill, scale_x, scale_y, scale_z, support_material='0' }) {
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slice-'));
  const gcodeFile = path.join(outputDir, 'output.gcode');
  try {
    // ตรวจและจำกัดค่าทุกตัวก่อนส่งให้ slicer (เดิมต่อ string เข้า shell ตรงๆ → ถูกสั่งรันคำสั่งบน server ได้)
    const layerH    = num(layer, 0.05, 0.35, 0.16).toFixed(2);
    const infillPct = Math.round(num(infill, 0, 100, 25));
    const sx = num(scale_x, 0.01, 20, 1), sy = num(scale_y, 0.01, 20, 1), sz = num(scale_z, 0.01, 20, 1);
    const useSupport = support_material==='1'||support_material==='true';
    // ขนาดฐานพิมพ์จริงของเครื่อง (Bambu P1P 256×256×256) — ถ้าไม่ระบุ PrusaSlicer ใช้ฐาน 200×200 ค่าเริ่มต้น
    // แล้วโมเดลที่กว้างเกิน ~200 มม. จะ error "Objects could not fit on the bed" (โดยเฉพาะตอนเปิด support)
    // วางกลางฐานเองและไม่ให้ slicer จัดเรียง (arrange) ใหม่
    const args = ['--export-gcode',
      '--bed-shape', `0x0,${BED_MM}x0,${BED_MM}x${BED_MM},0x${BED_MM}`, '--max-print-height', String(BED_MM),
      '--center', `${BED_MM/2},${BED_MM/2}`, '--dont-arrange',
      '--layer-height', layerH, '--fill-density', `${infillPct}%`, '--fill-pattern', 'grid'];
    if (useSupport) args.push('--support-material', '--support-material-auto', '--support-material-threshold', '45');
    if (sx!==1||sy!==1||sz!==1) args.push('--scale', `${sx*100},${sy*100},${sz*100}`);
    args.push('--output', gcodeFile, inputFile);
    console.log('Running slicer:', SLICER_BIN, args.join(' '));
    await runCommand(SLICER_BIN, args, useSupport ? 180000 : 120000);
    const r = parseGcode(gcodeFile, infillPct);
    return { success:true, weight_g:r.weight, print_time_hrs:r.timeHrs, print_time_str:r.timeStr, filament_m:r.filamentM, layer_count:r.layers,
             slice_token: signSlice(r.weight, r.timeHrs) };
  } finally { try { fs.rmSync(outputDir,{recursive:true}); } catch {} }
}

function parseGcode(gcodeFile, infill='25') {
  if (!fs.existsSync(gcodeFile)) throw new Error('ไม่พบไฟล์ gcode');
  const lines = fs.readFileSync(gcodeFile,'utf8').split('\n');
  let totalWeightG=0, timeHrs=null, timeStr=null, filamentM=null, layers=null;
  for (const line of lines) {
    const t = line.trim();
    if (!t.startsWith(';')) continue;
    const mG=t.match(/;\s*filament\s+used\s*\[g\]\s*=\s*([\d.]+)/i); if(mG) totalWeightG+=parseFloat(mG[1]);
    if(!totalWeightG){const m=t.match(/;\s*filament\s+used\s*\[mm3?\]\s*=\s*([\d.]+)/i);if(m)totalWeightG+=parseFloat(m[1])*1.24/1000;}
    if(!totalWeightG){const m=t.match(/;\s*filament\s+used\s*\[cm3?\]\s*=\s*([\d.]+)/i);if(m)totalWeightG+=parseFloat(m[1])*1.24;}
    if(!filamentM){const m=t.match(/;Filament\s+used:\s*([\d.]+)m$/i);if(m){filamentM=parseFloat(m[1]);if(!totalWeightG)totalWeightG=filamentM*Math.PI*(0.0875**2)*100*1.24;}}
    if(!timeHrs){const m=t.match(/^;TIME:(\d+)$/);if(m){const s=parseInt(m[1]);timeHrs=s/3600;timeStr=formatSecs(s);}}
    if(!timeHrs){const m=t.match(/;\s*estimated\s+printing\s+time.*?=\s*(.+)/i);if(m){timeStr=m[1].trim();timeHrs=parseTimeStr(timeStr);}}
    if(!layers){const m=t.match(/;\s*(?:total\s+)?layers?\s*(?:count\s*)?[:=]\s*(\d+)/i);if(m)layers=parseInt(m[1]);}
  }
  let weight=totalWeightG>0?totalWeightG:null;
  console.log('Parsed: weight=',weight,'timeHrs=',timeHrs);
  const n=parseInt(infill)||25;
  const WC = n<=15?1.850:n<=25?1.850+(n-15)/10*0.135:n<=50?1.985+(n-25)/25*0.115:n<=80?2.100+(n-50)/30*0.150:2.250;
  const TC = n<=15?0.400:n<=25?0.400+(n-15)/10*0.015:n<=50?0.415+(n-25)/25*0.015:n<=80?0.430+(n-50)/30*0.020:0.450;
  if(weight)weight*=WC; if(timeHrs)timeHrs*=TC;
  if(!weight&&!timeHrs)throw new Error('ไม่สามารถ parse gcode');
  return { weight:Math.round((weight||0)*100)/100, timeHrs:Math.round((timeHrs||0)*100)/100, timeStr:formatSecs(Math.round((timeHrs||0)*3600)), filamentM:filamentM?Math.round(filamentM*100)/100:null, layers:layers||null };
}

const SLICER_BIN = process.env.SLICER_BIN || 'prusa-slicer';
const BED_MM = 256; // ฐานพิมพ์ Bambu P1P (เว็บจำกัดขนาดโมเดลไว้ที่ 245 มม. เผื่อขอบ)
function runCommand(bin,args,timeout=60000){return new Promise((res,rej)=>execFile(bin,args,{timeout,maxBuffer:10*1024*1024},(e,out,err)=>{if(e){const msg=(err||e.message||'');console.error('[slicer]',msg.slice(-2000));if(e.killed)return rej(new Error('โมเดลนี้ใช้เวลาคำนวณนานเกินไป — ลองปิด support หรือลดความละเอียด แล้วกดคำนวณใหม่'));if(/could not fit|outside.*(print|bed)/i.test(msg))return rej(new Error('โมเดลใหญ่เกินฐานพิมพ์ (สูงสุด 245 × 245 × 245 มม.) — ลดขนาดแล้วลองใหม่'));return rej(new Error('ไม่สามารถ slice ไฟล์ได้ — ตรวจสอบว่าไฟล์โมเดลถูกต้อง'));}res(out);}));}
function parseTimeStr(s){let h=0,m=0,sec=0;const hm=s.match(/(\d+)h/);if(hm)h=+hm[1];const mm=s.match(/(\d+)m/);if(mm)m=+mm[1];const sm=s.match(/(\d+)s/);if(sm)sec=+sm[1];return h+m/60+sec/3600;}
function formatSecs(t){const h=Math.floor(t/3600),m=Math.floor((t%3600)/60),s=t%60;return[h&&`${h}h`,m&&`${m}m`,`${s}s`].filter(Boolean).join(' ');}

app.listen(PORT, () => console.log(`Print3DHub API v2 on port ${PORT}`));
