-- Enrolamiento de proveedores de transporte de GL Nexus (Carlos 25-12-2026).
-- Tablas cerradas: RLS sin políticas y sin permisos para anon/authenticated. Solo las usa la función "enrolamiento".
create table if not exists public.enrol_proveedores (
  id uuid primary key default gen_random_uuid(),
  token text not null unique,
  alias text not null,
  rut text, razon_social text, contacto text, telefono text, correo text,
  estado text not null default 'en_curso' check (estado in ('en_curso','enviado','aprobado','observado')),
  observacion text,
  activo boolean not null default true,
  creado timestamptz not null default now(),
  actualizado timestamptz not null default now(),
  enviado_en timestamptz
);
create table if not exists public.enrol_camiones (
  id uuid primary key default gen_random_uuid(),
  proveedor_id uuid not null references public.enrol_proveedores(id) on delete cascade,
  patente text not null, tipo text,
  creado timestamptz not null default now(),
  unique (proveedor_id, patente)
);
create table if not exists public.enrol_choferes (
  id uuid primary key default gen_random_uuid(),
  proveedor_id uuid not null references public.enrol_proveedores(id) on delete cascade,
  rut text not null, nombre text not null,
  creado timestamptz not null default now(),
  unique (proveedor_id, rut)
);
create table if not exists public.enrol_archivos (
  id uuid primary key default gen_random_uuid(),
  proveedor_id uuid not null references public.enrol_proveedores(id) on delete cascade,
  camion_id uuid references public.enrol_camiones(id) on delete cascade,
  chofer_id uuid references public.enrol_choferes(id) on delete cascade,
  tipo text not null, vence date, path text not null,
  subido timestamptz not null default now(),
  check ((camion_id is null) <> (chofer_id is null))
);
create index if not exists enrol_archivos_prov on public.enrol_archivos (proveedor_id);
create table if not exists public.enrol_sesiones (
  token_hash text primary key,
  expira timestamptz not null
);

alter table public.enrol_proveedores enable row level security;
alter table public.enrol_camiones enable row level security;
alter table public.enrol_choferes enable row level security;
alter table public.enrol_archivos enable row level security;
alter table public.enrol_sesiones enable row level security;
revoke all on public.enrol_proveedores, public.enrol_camiones, public.enrol_choferes, public.enrol_archivos, public.enrol_sesiones from anon, authenticated;

-- Con el PIN Nexus entrega una sesión de 12 horas para la pestaña Proveedores de GL Nexus
create or replace function public.enrol_admin_sesion(p_clave text) returns text
language plpgsql security definer set search_path = '' as $f$
declare v text;
begin
  if not somos_b2b.nexus_verificar(p_clave) then return null; end if;
  delete from public.enrol_sesiones where expira < now();
  v := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.enrol_sesiones (token_hash, expira)
  values (encode(extensions.digest(v, 'sha256'), 'hex'), now() + interval '12 hours');
  return v;
end $f$;
revoke all on function public.enrol_admin_sesion(text) from public;
grant execute on function public.enrol_admin_sesion(text) to anon, authenticated;

-- Carpeta privada para los documentos y fotos (sin políticas: nadie entra con la clave pública)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('enrolamiento', 'enrolamiento', false, 8388608, array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do nothing;
