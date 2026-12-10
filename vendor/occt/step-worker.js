// อ่านไฟล์ STEP ใน Web Worker: ตัวอ่าน (Emscripten/embind) ต้องสร้างฟังก์ชันจากข้อความ
// ซึ่ง CSP ของหน้าเว็บห้ามไว้ — worker ได้นโยบายของไฟล์ตัวเอง และยังไม่ทำให้หน้าเว็บค้างตอนอ่าน
importScripts('occt-import-js.js');
let occtReady = null;
onmessage = async (ev) => {
  const d = ev.data;
  try {
    if (d.type === 'init') {
      occtReady = occtimportjs(d.wasmBinary ? { wasmBinary: d.wasmBinary, locateFile: (f) => f } : { locateFile: (f) => f });
      await occtReady;
      postMessage({ id: d.id, ok: true });
    } else if (d.type === 'read') {
      const occt = await occtReady;
      const res = occt.ReadStepFile(new Uint8Array(d.buffer), d.params);
      const meshes = (res && res.success && res.meshes) ? res.meshes.map((m) => ({
        position: new Float32Array(m.attributes.position.array),
        index: new Uint32Array(m.index.array),
      })) : [];
      postMessage({ id: d.id, ok: !!(res && res.success), meshes },
        meshes.flatMap((m) => [m.position.buffer, m.index.buffer]));
    }
  } catch (e) {
    postMessage({ id: d.id, ok: false, error: String((e && e.message) || e) });
  }
};
