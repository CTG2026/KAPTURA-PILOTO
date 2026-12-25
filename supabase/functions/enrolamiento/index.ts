// Enrolamiento de proveedores de transporte de GL Nexus (Carlos 25-12-2026).
// Dos entradas: el proveedor con el token de su link (t) y GL Nexus con la sesión que da el PIN (s).
// Las tablas enrol_* y la carpeta "enrolamiento" están cerradas; solo se llega por aquí.
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type, authorization, apikey, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
function claveNueva(v: string) { try { const o = JSON.parse(Deno.env.get(v) || '{}'); return (o.default || Object.values(o)[0] || '') as string; } catch (_) { return ''; } }
const db = createClient(Deno.env.get('SUPABASE_URL')!, claveNueva('SUPABASE_SECRET_KEYS') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const BUCKET = 'enrolamiento';
const DOC_CAMION = ['permiso_circ', 'rev_tecnica', 'soap', 'seguro_carga', 'resol_san', 'foto_frente', 'foto_atras', 'foto_izq', 'foto_der'];
const DOC_CHOFER = ['cedula', 'licencia', 'hoja_vida'];
const SIN_FECHA = ['foto_frente', 'foto_atras', 'foto_izq', 'foto_der', 'hoja_vida'];
const TIPOS_EQ = ['Tracto', 'Camión', 'Camión thermo', 'Semirremolque', 'Semirremolque thermo', 'Carro / acoplado'];
const MAX_EQ = 60, MAX_CH = 80;

class Aviso extends Error {}
const txt = (v: unknown, n = 120) => String(v ?? '').trim().slice(0, n);
function rutOk(v: unknown) {
  const r = String(v ?? '').toUpperCase().replace(/[^0-9K]/g, '');
  if (!/^\d{7,8}[0-9K]$/.test(r)) return null;
  const c = r.slice(0, -1); let s = 0, m = 2;
  for (let i = c.length - 1; i >= 0; i--) { s += +c[i] * m; m = m === 7 ? 2 : m + 1; }
  const d = 11 - (s % 11), dv = d === 11 ? '0' : d === 10 ? 'K' : String(d);
  return dv === r.slice(-1) ? Number(c).toLocaleString('de-DE') + '-' + dv : null;
}
async function ok<T>(q: PromiseLike<{ data: T; error: any }>): Promise<T> {
  const { data, error } = await q; if (error) throw new Error(error.message); return data;
}
async function sha(s: string) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, '0')).join('');
}
async function detalle(p: any) {
  const [camiones, choferes, archivos] = await Promise.all([
    ok(db.from('enrol_camiones').select('id,patente,tipo').eq('proveedor_id', p.id).order('creado')),
    ok(db.from('enrol_choferes').select('id,rut,nombre').eq('proveedor_id', p.id).order('creado')),
    ok(db.from('enrol_archivos').select('id,camion_id,chofer_id,tipo,vence,path,subido').eq('proveedor_id', p.id)),
  ]) as any[];
  if (archivos.length) {
    const s = await ok(db.storage.from(BUCKET).createSignedUrls(archivos.map((a: any) => a.path), 3600)) as any[];
    archivos.forEach((a: any, i: number) => { a.url = s[i]?.signedUrl || null; a.ext = a.path.split('.').pop(); delete a.path; });
  }
  const { token: _t, ...prov } = p;
  return { proveedor: prov, camiones, choferes, archivos };
}
async function borrarArchivos(q: any) {
  const L = await ok(q) as any[];
  if (!L.length) return;
  await ok(db.storage.from(BUCKET).remove(L.map(a => a.path)));
  await ok(db.from('enrol_archivos').delete().in('id', L.map(a => a.id)));
}
// Cualquier cambio del proveedor vuelve su ficha a "en curso" para que GL Nexus la revise de nuevo
const tocar = (p: any, mas: Record<string, unknown> = {}) =>
  ok(db.from('enrol_proveedores').update({ estado: 'en_curso', actualizado: new Date().toISOString(), ...mas }).eq('id', p.id));

async function subir(p: any, b: any) {
  const tipo = String(b.tipo || '');
  const col = b.camion_id ? 'camion_id' : 'chofer_id', dueno = String(b.camion_id || b.chofer_id || '');
  if (!(b.camion_id ? DOC_CAMION : DOC_CHOFER).includes(tipo)) throw new Aviso('Tipo de documento no válido.');
  const d = await ok(db.from(b.camion_id ? 'enrol_camiones' : 'enrol_choferes').select('id').eq('id', dueno).eq('proveedor_id', p.id).maybeSingle());
  if (!d) throw new Aviso('Ese equipo o chofer ya no está en tu lista.');
  const vence = SIN_FECHA.includes(tipo) ? null : String(b.vence || '');
  if (vence !== null && !/^20\d\d-\d\d-\d\d$/.test(vence)) throw new Aviso('Falta la fecha de vencimiento.');
  let bin: Uint8Array;
  try { bin = Uint8Array.from(atob(String(b.data || '')), c => c.charCodeAt(0)); } catch (_) { throw new Aviso('El archivo llegó dañado.'); }
  if (!bin.length || bin.length > 8 * 1024 * 1024) throw new Aviso('El archivo supera 8 MB.');
  const mime = bin[0] === 0xFF && bin[1] === 0xD8 ? 'image/jpeg' : bin[0] === 0x89 && bin[1] === 0x50 ? 'image/png'
    : bin[0] === 0x25 && bin[1] === 0x50 && bin[2] === 0x44 && bin[3] === 0x46 ? 'application/pdf'
    : bin[8] === 0x57 && bin[9] === 0x45 && bin[10] === 0x42 && bin[11] === 0x50 ? 'image/webp' : null;
  if (!mime) throw new Aviso('Solo se aceptan fotos o PDF.');
  if (tipo.startsWith('foto_') && mime === 'application/pdf') throw new Aviso('Aquí va una foto.');
  const path = `${p.id}/${crypto.randomUUID()}.${mime === 'application/pdf' ? 'pdf' : mime.split('/')[1].replace('jpeg', 'jpg')}`;
  await ok(db.storage.from(BUCKET).upload(path, bin, { contentType: mime, upsert: false }));
  await borrarArchivos(db.from('enrol_archivos').select('id,path').eq('proveedor_id', p.id).eq(col, dueno).eq('tipo', tipo));
  await ok(db.from('enrol_archivos').insert({ proveedor_id: p.id, [col]: dueno, tipo, vence, path }));
  await tocar(p);
}

async function proveedor(b: any) {
  const t = String(b.t || '');
  const p = /^[0-9a-f]{48}$/.test(t) ? await ok(db.from('enrol_proveedores').select('*').eq('token', t).eq('activo', true).maybeSingle()) as any : null;
  if (!p) throw new Aviso('LINK');
  if (b.accion === 'empresa') {
    const rut = rutOk(b.rut); if (!rut) throw new Aviso('El RUT de la empresa no es válido.');
    const razon = txt(b.razon_social), contacto = txt(b.contacto, 80), fono = txt(b.telefono, 30), correo = txt(b.correo, 80);
    if (!razon) throw new Aviso('Falta el nombre o razón social.');
    await tocar(p, { rut, razon_social: razon, contacto, telefono: fono, correo });
  } else if (b.accion === 'camion') {
    const patente = String(b.patente || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!/^[A-Z]{2}[A-Z0-9]{2}\d{2}$/.test(patente)) throw new Aviso('La patente no es válida. Ejemplo: ABCD12.');
    if (!TIPOS_EQ.includes(b.tipo)) throw new Aviso('Elige el tipo de equipo.');
    const L = await ok(db.from('enrol_camiones').select('patente').eq('proveedor_id', p.id)) as any[];
    if (L.some(x => x.patente === patente)) throw new Aviso('Esa patente ya está en tu lista.');
    if (L.length >= MAX_EQ) throw new Aviso('Llegaste al máximo de equipos.');
    await ok(db.from('enrol_camiones').insert({ proveedor_id: p.id, patente, tipo: b.tipo })); await tocar(p);
  } else if (b.accion === 'chofer') {
    const rut = rutOk(b.rut); if (!rut) throw new Aviso('El RUT del chofer no es válido.');
    const nombre = txt(b.nombre, 80); if (!nombre) throw new Aviso('Falta el nombre del chofer.');
    const L = await ok(db.from('enrol_choferes').select('rut').eq('proveedor_id', p.id)) as any[];
    if (L.some(x => x.rut === rut)) throw new Aviso('Ese chofer ya está en tu lista.');
    if (L.length >= MAX_CH) throw new Aviso('Llegaste al máximo de choferes.');
    await ok(db.from('enrol_choferes').insert({ proveedor_id: p.id, rut, nombre })); await tocar(p);
  } else if (b.accion === 'quitar') {
    const tabla = b.que === 'camion' ? 'enrol_camiones' : 'enrol_choferes', col = b.que === 'camion' ? 'camion_id' : 'chofer_id';
    await borrarArchivos(db.from('enrol_archivos').select('id,path').eq('proveedor_id', p.id).eq(col, String(b.id)));
    await ok(db.from(tabla).delete().eq('id', String(b.id)).eq('proveedor_id', p.id)); await tocar(p);
  } else if (b.accion === 'subir') {
    await subir(p, b);
  } else if (b.accion === 'enviar') {
    if (!p.rut) throw new Aviso('Primero completa los datos de tu empresa.');
    const ahora = new Date().toISOString();
    await ok(db.from('enrol_proveedores').update({ estado: 'enviado', observacion: null, enviado_en: ahora, actualizado: ahora }).eq('id', p.id));
  } else if (b.accion !== 'ver') throw new Aviso('Acción no válida.');
  return detalle(await ok(db.from('enrol_proveedores').select('*').eq('id', p.id).single()));
}

async function admin(b: any) {
  const s = await ok(db.from('enrol_sesiones').select('expira').eq('token_hash', await sha(String(b.s))).maybeSingle()) as any;
  if (!s || new Date(s.expira) < new Date()) throw new Aviso('SESION');
  if (b.accion === 'a_crear') {
    const alias = txt(b.alias, 80); if (!alias) throw new Aviso('Falta el nombre del proveedor.');
    const token = [...crypto.getRandomValues(new Uint8Array(24))].map(x => x.toString(16).padStart(2, '0')).join('');
    const p = await ok(db.from('enrol_proveedores').insert({ token, alias }).select('id').single()) as any;
    return { id: p.id, token };
  }
  if (b.accion === 'a_lista') {
    const [proveedores, camiones, choferes, archivos] = await Promise.all([
      ok(db.from('enrol_proveedores').select('*').order('creado', { ascending: false })),
      ok(db.from('enrol_camiones').select('id,proveedor_id,patente,tipo')),
      ok(db.from('enrol_choferes').select('id,proveedor_id,nombre')),
      ok(db.from('enrol_archivos').select('proveedor_id,camion_id,chofer_id,tipo,vence')),
    ]);
    return { proveedores, camiones, choferes, archivos };
  }
  const id = String(b.id || '');
  if (b.accion === 'a_estado') {
    if (!['aprobado', 'observado'].includes(b.estado)) throw new Aviso('Estado no válido.');
    await ok(db.from('enrol_proveedores').update({ estado: b.estado, observacion: b.estado === 'observado' ? txt(b.observacion, 600) : null, actualizado: new Date().toISOString() }).eq('id', id));
  } else if (b.accion === 'a_activo') {
    await ok(db.from('enrol_proveedores').update({ activo: !!b.activo }).eq('id', id));
  } else if (b.accion !== 'a_ver') throw new Aviso('Acción no válida.');
  return detalle(await ok(db.from('enrol_proveedores').select('*').eq('id', id).single()));
}

Deno.serve(async (req) => {
  const R = (b: unknown, st = 200) => new Response(JSON.stringify(b), { status: st, headers: { ...CORS, 'Content-Type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return R({ error: 'Solo POST' }, 405);
  if (+(req.headers.get('content-length') || 0) > 12_000_000) return R({ error: 'El archivo supera 8 MB.' }, 413);
  try {
    const b = await req.json();
    return R(b.s ? await admin(b) : await proveedor(b));
  } catch (e) {
    if (e instanceof Aviso) return R({ error: e.message }, 400);
    console.error('enrolamiento', (e as Error).message);
    return R({ error: 'No se pudo completar. Intenta de nuevo.' }, 500);
  }
});
