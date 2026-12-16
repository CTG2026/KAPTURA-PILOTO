// Avisos de Kaptura por Telegram (bot Kaptura TM) a Carlos y Claudio (Carlos 23-11-2026).
// tipo 'servicio': lo llama un trigger al registrarse un servicio. tipo 'diario': pg_cron a las 21:00 (Chile).
// tipo 'prueba_servicio': mismo aviso de servicio, solo a Carlos (para probar el formato).
// Destinatarios: quienes tocaron Iniciar en el bot (se guardan en tareas recurrencia='telegram_chats'). No imprime el token.
const URL0 = Deno.env.get('SUPABASE_URL')!;
const EMP = 'transportes_madrid';
function clave(v: string) { try { const o = JSON.parse(Deno.env.get(v) || '{}'); return o.default || Object.values(o)[0] || ''; } catch (_) { return ''; } }
const KEY = clave('SUPABASE_SECRET_KEYS') || clave('SUPABASE_PUBLISHABLE_KEYS');
const H = { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' };
const TOK = ((Deno.env.get('TELEGRAM_BOT_TOKEN') || '').match(/\d{6,}:[A-Za-z0-9_-]{20,}/) || [''])[0];
const db = async (q: string) => { const r = await fetch(URL0 + '/rest/v1/' + q, { headers: H }); return r.ok ? await r.json() : []; };
const tg = (m: string, body: unknown) => fetch('https://api.telegram.org/bot' + TOK + '/' + m, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json()).catch(() => ({}));
const fm = (v: number) => '$' + Math.round(v || 0).toLocaleString('es-CL');
const esc = (s: unknown) => String(s ?? '').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c] as string));
const notas = (n: unknown) => { try { return typeof n === 'string' ? JSON.parse(n) : (n || {}); } catch (_) { return {}; } };

async function chats() {
  const fila = (await db(`tareas?select=id,titulo&empresa=eq.${EMP}&recurrencia=eq.telegram_chats&limit=1`))[0];
  let C: Record<string, string> = {};
  try { C = fila ? JSON.parse(fila.titulo).chats || {} : {}; } catch (_) { C = {}; }
  const u = await tg('getUpdates', {});
  let nuevo = false;
  for (const x of (u.result || [])) { const c = (x.message || x.my_chat_member || {}).chat; if (c && c.type === 'private' && !C[String(c.id)]) { C[String(c.id)] = [c.first_name, c.last_name].filter(Boolean).join(' '); nuevo = true; } }
  if (nuevo) {
    const t = JSON.stringify({ chats: C });
    if (fila) await fetch(URL0 + '/rest/v1/tareas?id=eq.' + fila.id, { method: 'PATCH', headers: H, body: JSON.stringify({ titulo: t }) });
    else await fetch(URL0 + '/rest/v1/tareas', { method: 'POST', headers: H, body: JSON.stringify({ empresa: EMP, titulo: t, recurrencia: 'telegram_chats', activa: true, creada_por: 'Kaptura' }) });
  }
  return C;
}
async function enviar(txt: string, solo?: string) {
  const C = await chats();
  const ids = solo ? Object.keys(C).filter((k) => C[k].includes(solo)) : Object.keys(C);
  for (const id of ids) await tg('sendMessage', { chat_id: id, text: txt, parse_mode: 'HTML', disable_web_page_preview: true });
  return ids.length;
}
function hoyCL() { return new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10); }

/* Precio del servicio igual que Kaptura (precioSvc): tarifa + rechazo 39,7% + retiro IFCO $85.000 */
function precio(s: any) {
  const n = notas(s.notas), e = n.extras || {}, m = n.marcas || {}, me = n.marcas_ent || null, E = me ? [] : (n.entregas || []), b = +s.tarifa_neta || 0;
  const rech = !!(m.rechazo || (me && me.rechazo) || e.retorno || E.some((x: any) => x && x.rechazo));
  const ifco = !!(m.retiro || (me && me.retiro) || e.retiro_ifco || E.some((x: any) => x && x.retiro_ifco));
  return { v: b + (rech ? Math.round(b * 0.397) : 0) + (ifco ? 85000 : 0), rech, ifco };
}

/* Aviso de facturación (Carlos 16-12-2026): un día antes del 15 y del 30 pedir proformas, liquidaciones u OC.
   Ciclos desde el 14 y desde el día min(29, último-1); se repite cada noche hasta que Carlos marque Hecha
   en Tareas del día de Nexus (tareas_admin tarea 'nx_fact'). Misma regla que factInicio de nexus-comercial.html. */
function factInicio(hoy: string) {
  const y = +hoy.slice(0, 4), m = +hoy.slice(5, 7), d = +hoy.slice(8, 10), z = (n: number) => String(n).padStart(2, '0');
  const P = (yy: number, mm: number) => Math.min(29, new Date(Date.UTC(yy, mm, 0)).getUTCDate() - 1);
  if (d >= P(y, m)) return `${y}-${z(m)}-${z(P(y, m))}`;
  if (d >= 14) return `${y}-${z(m)}-14`;
  const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1;
  return `${py}-${z(pm)}-${z(P(py, pm))}`;
}
async function avisoFact(f: string) {
  const ini = factInicio(f);
  const r = await db(`tareas_admin?select=fecha&empresa=eq.${EMP}&tarea=eq.nx_fact&fecha=gte.${ini}&limit=1`);
  if (r.length) return '';
  const atr = ini < f ? ` (pendiente desde el ${ini.split('-').reverse().slice(0, 2).join('-')})` : '';
  return `\n🧾 <b>Facturación: pedir proformas, liquidaciones u OC a los clientes</b> (DDC, EBLOOMS, Ateuro)${atr}.\nMárcala Hecha en Tareas del día de Nexus para que no se repita.`;
}

Deno.serve(async (req) => {
  if (!TOK) return new Response('Falta TELEGRAM_BOT_TOKEN');
  let b: any = {}; try { b = await req.json(); } catch (_) { /* */ }
  if ((b.tipo === 'servicio' || b.tipo === 'prueba_servicio') && b.id) {
    if (b.tipo === 'servicio') await new Promise((r) => setTimeout(r, 4000)); // deja que se complete el registro (código, entregas)
    const s = (await db(`servicios_piloto?select=*&servicio_id=eq.${encodeURIComponent(b.id)}`))[0];
    if (!s || s.empresa !== EMP || s.modo !== 'registro_tm') return new Response('sin servicio');
    const n = notas(s.notas), ex = n.extras || {}, ac = ex.acoplado_reemplazo || n.acoplado || '';
    const E = (n.entregas || []).map((e: any) => '· ' + esc(e.hora || '') + ' ' + esc(e.local || e.obs || ''));
    /* Aviso legible (Carlos 29-11): fecha del servicio, cliente, propio TM o tercero, equipo, conductor, tarifa */
    const pat = String(s.patente || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const TM = ['DSBZ64', 'ZV7780', 'SP7736', 'CWVH329', 'CWVH32', 'DZZW14', 'XJ3908', 'GXYD90'];
    const TER = ['CRGH71', 'BSBP47', 'DBZH72', 'DKRK21', 'FDPY84', 'CWHG57', 'DTCZ17'];
    const ter = n.tipo_spot === 'tercero' || /^tercero/i.test(s.conductor || '') || /Francisco Fuentes/i.test(s.conductor || '') || TER.includes(pat);
    const tipo = ter ? '🤝 Tercero' : TM.includes(pat) ? '🏢 Propio TM' : '⚠️ Equipo no registrado en TM';
    const fd = String(s.fecha || '').split('-').reverse().slice(0, 2).join('-');
    const atr = !!s.fecha && s.fecha < hoyCL();
    const svc = String(n.servicio_sistema || '').replace(/^SPOT · /, '').replace(/^[^:]*:\s*/, '');
    const cli = s.cliente || (/^SPOT/.test(n.servicio_sistema || '') ? 'Spot (sin cliente)' : 'Sin cliente');
    const txt = `✅ <b>${esc(n.codigo || 'Servicio')} · servicio del ${esc(fd)}</b>${atr ? ' ⏰ <i>registrado atrasado</i>' : ''}\n` +
      `👥 <b>${esc(cli)}</b> · ${esc(svc)}\n` +
      `${tipo} · 🚛 ${esc(s.patente || '?')}${ac ? ' + ' + esc(ac) : ''}\n` +
      `👤 ${esc(String(s.conductor || '').replace(/^Tercero:\s*/i, ''))}\n` +
      `💲 ${s.tarifa_neta ? fm(+s.tarifa_neta) + ' neto' : '⚠️ sin tarifa'}` +
      (n.observacion ? `\n📝 ${esc(n.observacion)}` : '') +
      (E.length ? `\n${E.length} entrega(s):\n${E.join('\n')}` : '');
    return new Response('enviado a ' + (await enviar(txt, b.tipo === 'prueba_servicio' ? 'Carlos' : undefined)));
  }
  if (b.tipo === 'diario' || b.tipo === 'prueba') {
    const f = b.fecha || hoyCL();
    const S = await db(`servicios_piloto?select=conductor,cliente,patente,tarifa_neta,notas&empresa=eq.${EMP}&modo=eq.registro_tm&estado=neq.anulado&fecha=eq.${f}`);
    const Ent = await db(`entregas?select=conductor,local&empresa=eq.${EMP}&fecha=eq.${f}&estado=neq.prueba&servicio_id=is.null`);
    const venta = S.reduce((a: number, x: any) => a + (+x.tarifa_neta || 0), 0);
    const porC: Record<string, number> = {}; S.forEach((x: any) => { porC[x.cliente || 'Sin cliente'] = (porC[x.cliente || 'Sin cliente'] || 0) + 1; });
    const sinR: Record<string, number> = {}; Ent.forEach((e: any) => { if (!S.some((x: any) => x.conductor === e.conductor)) sinR[e.conductor] = (sinR[e.conductor] || 0) + 1; });
    /* Control diario (Carlos 30-11): equipos con GPS que se movieron sin servicio registrado ese día */
    const ini = new Date(f + 'T03:00:00Z'), fin = new Date(ini.getTime() + 864e5);
    const G = await db(`gps_viajes?select=patente,km,inicio&tipo=eq.viaje&inicio=gte.${ini.toISOString()}&inicio=lt.${fin.toISOString()}`);
    const kmG: Record<string, number> = {}; G.forEach((g: any) => { kmG[g.patente] = (kmG[g.patente] || 0) + (+g.km || 0); });
    const usa = (p: string) => S.some((x: any) => { const n = notas(x.notas), ex = n.extras || {}; return [x.patente, n.acoplado, ex.acoplado_reemplazo].some((z) => String(z || '').toUpperCase().replace(/[^A-Z0-9]/g, '').startsWith(p)); });
    const gpsSin = Object.entries(kmG).filter(([p, k]) => k >= 20 && !usa(p)).map(([p, k]) => `· ${esc(p)}: ${Math.round(k)} km sin servicio registrado`);
    /* Control EBLOOMS: cada servicio del día con su precio y lo que hay que revisar (pallets, IFCO, rechazo, guía) */
    const EB = S.filter((x: any) => x.cliente === 'EBLOOMS').map((x: any) => {
      const n = notas(x.notas), p = precio(x), ob: string[] = [];
      if (!(n.guias || []).length) ob.push('sin guía');
      if (!x.tarifa_neta) ob.push('sin tarifa');
      return `· ${esc(n.codigo || '')} ${esc(String(x.patente || ''))} · ${esc(String(n.servicio_sistema || '').replace(/^EBLOOMS:\s*/, ''))} · ${fm(p.v)}${p.ifco ? ' (con IFCO)' : ''}${p.rech ? ' (con rechazo)' : ''}${ob.length ? ' ⚠ ' + ob.join(', ') : ''}`;
    });
    const txt = (b.tipo === 'prueba' ? '🧪 <b>Prueba del bot Kaptura TM</b>\n' : '') + `📋 <b>Resumen del día ${f.split('-').reverse().join('-')}</b>\n${S.length} servicio(s) · venta neta ${fm(venta)}` +
      (Object.keys(porC).length ? '\n' + Object.entries(porC).map(([c, k]) => `· ${esc(c)}: ${k}`).join('\n') : '') +
      (Object.keys(sinR).length ? '\n⚠ <b>Entregas sin servicio registrado</b>:\n' + Object.entries(sinR).map(([c, k]) => `· ${esc(c)} (${k} entrega(s))`).join('\n') : '\n✔ Todos los choferes con entregas registraron su servicio.') +
      (gpsSin.length ? '\n🛰 <b>GPS: equipo que se movió sin servicio registrado</b>:\n' + gpsSin.join('\n') : '\n✔ GPS: todos los equipos que se movieron tienen servicio.') +
      '\n🌸 <b>EBLOOMS del día</b> (revisar pallets, IFCO y rechazo):\n' + (EB.length ? EB.join('\n') : '· sin servicios registrados') +
      (await avisoFact(f));
    return new Response('enviado a ' + (await enviar(txt, b.tipo === 'prueba' ? 'Carlos' : undefined)));
  }
  return new Response('tipo no válido');
});
