"use strict";
const $ = id => document.getElementById(id);
const token = sessionStorage.getItem("token");
const roles = (JSON.parse(sessionStorage.getItem("usuario") || "{}").roles || []).map(r => r.toUpperCase());
const dinero = v => v == null ? "Sin precio" : new Intl.NumberFormat("es-AR", {style:"currency",currency:"ARS"}).format(v);
const fechaPrecio = a => a.fecha_precio ? a.fecha_precio.split("-").reverse().join("/") : "—";
const proveedorPrecio = a => a.proveedor_precio || "Sin dato";
let articulos = [], seleccionado = null, filtros = {planillas: []};
let revision = 0;
const temporales = new Map();
let articuloTemporal = null;
function mensaje(texto) { $("mensaje").textContent = texto; }
async function api(ruta, opciones = {}) {
  const r = await fetch("/administracion/precios" + ruta, {...opciones, headers: {
    Authorization: `Bearer ${token}`, "Content-Type": "application/json"
  }, cache: "no-store"});
  if (!r.ok) {
    let datos; try { datos = await r.json(); } catch { /* respuesta sin JSON */ }
    throw Error(typeof datos?.detail === "string" ? datos.detail : `No se pudo completar la operación (${r.status}).`);
  }
  return r.json();
}
function celda(fila, texto) { const c = document.createElement("td"); c.textContent = texto; fila.append(c); return c; }
function mostrarCatalogo() {
  $("catalogo").replaceChildren();
  const busqueda = $("busqueda").value.trim().toLocaleLowerCase("es");
  for (const a of articulos.filter(a => a.nombre.toLocaleLowerCase("es").includes(busqueda))) {
    const fila = document.createElement("tr");
    celda(fila, a.nombre + (a.activo ? "" : " (inactivo)")); celda(fila, a.unidad); celda(fila, dinero(a.precio_unitario));
    celda(fila, fechaPrecio(a)); celda(fila, proveedorPrecio(a));
    const boton = document.createElement("button"); boton.type = "button"; boton.textContent = "Editar precio";
    boton.onclick = () => {
      seleccionado = a.id; $("editor").hidden = false;
      $("articulo-elegido").textContent = `${a.nombre} · ${a.unidad}`;
      $("precio").value = a.precio_unitario ?? ""; $("precio").focus();
    };
    celda(fila, "").append(boton); $("catalogo").append(fila);
  }
}
function opcionesPlanillas() {
  $("planilla").replaceChildren(new Option("Todas", ""));
  for (const p of filtros.planillas) {
    if ($("obra").value && String(p.obra_id) !== $("obra").value) continue;
    const fecha = p.fecha_compra ? String(p.fecha_compra).slice(0,10) : "";
    if ($("fecha").value && (!fecha || fecha > $("fecha").value)) continue;
    $("planilla").add(new Option(`#${p.id} · ${p.obra} · ${fecha || "Sin fecha"}`, p.id));
  }
}
function editarTemporal(a) {
  articuloTemporal = a;
  $("temporal-articulo").textContent = a.unidad ? `${a.nombre} · ${a.unidad}` : a.nombre;
  $("temporal-referencia").textContent = `Precio de referencia: ${dinero(a.precio_referencia)} · ${fechaPrecio(a)} · ${proveedorPrecio(a)}`;
  $("temporal-importe").value = temporales.get(a.id) ?? a.precio_referencia ?? "";
  $("temporal-error").textContent = "";
  $("temporal-quitar").disabled = !temporales.has(a.id);
  $("temporal-dialogo").showModal();
  $("temporal-importe").focus();
}

$("temporal-form").onsubmit = e => {
  e.preventDefault();
  if (!articuloTemporal) return;
  const valor = $("temporal-importe").value.trim();
  if (valor && (!/^\d+(?:[.,]\d{1,2})?$/.test(valor) || Number(valor.replace(",", ".")) > 99999999999999.99)) {
    $("temporal-error").textContent = "Ingresá un precio no negativo, sin separador de miles y con hasta dos decimales.";
    return;
  }
  if (valor) temporales.set(articuloTemporal.id, valor);
  else temporales.delete(articuloTemporal.id);
  $("temporal-dialogo").close();
  calcular();
};
$("temporal-quitar").onclick = () => {
  if (!articuloTemporal) return;
  temporales.delete(articuloTemporal.id);
  $("temporal-dialogo").close();
  calcular();
};
$("temporal-cancelar").onclick = () => $("temporal-dialogo").close();

function invalidar() {
  $("sin-precio").replaceChildren();
  revision++; $("total").textContent = ""; $("resumen").replaceChildren();
  $("aviso").textContent = "Los filtros cambiaron. Presioná Calcular para actualizar.";
}
async function calcular() {
  const version = ++revision;
  $("sin-precio").replaceChildren();
  $("total").textContent = "Calculando…"; $("resumen").replaceChildren(); $("aviso").textContent = "";
  const query = new URLSearchParams();
  for (const [id, clave] of [["fecha","fecha"],["obra","obra_id"],["planilla","planilla_id"]]) if ($(id).value) query.set(clave,$(id).value);
  query.set("solo_aprobadas", $("aprobadas").checked);
  try {
    const r = await api("/estimacion?" + query, temporales.size ? {
      method: "POST", body: JSON.stringify({precios: Object.fromEntries(temporales)})
    } : {});
    if (version !== revision) return;
    $("total").textContent = `${r.completo ? "Efectivo estimado" : "Estimación parcial"}: ${dinero(r.total_estimado)}`;
    $("alcance").textContent = `${r.solicitudes} solicitudes · ${r.articulos.length} artículos`;
    $("aviso").textContent = r.articulos_sin_precio ? `Faltan precios para ${r.articulos_sin_precio} artículos (${r.solicitudes_sin_precio} solicitudes). No están incluidos en el importe.` : (r.solicitudes ? "Todos los artículos incluidos tienen precio." : "No hay solicitudes pendientes con estos filtros.");
    const faltantes = r.articulos.filter(a => a.precio_unitario == null);
    if(!faltantes.length) $("sin-precio").textContent = "No hay artículos sin precio en esta selección.";
    for(const a of faltantes) {
      const li = document.createElement("li");
      li.textContent = `${a.nombre} · ${a.cantidad} ${a.unidad} · ${a.solicitudes} solicitudes `;
      const boton = document.createElement("button"); boton.type = "button";
      boton.textContent = "Estimar precio"; boton.onclick = () => editarTemporal(a);
      li.append(boton); $("sin-precio").append(li);
    }
    for (const a of r.articulos) {
      const fila = document.createElement("tr");
      fila.className = "fila-estimacion";
      fila.onclick = () => editarTemporal(a);
      const abrir = document.createElement("button");
      abrir.type = "button"; abrir.className = "articulo-estimacion";
      abrir.textContent = a.nombre;
      abrir.setAttribute("aria-label", `Estimar precio de ${a.nombre}`);
      abrir.onclick = e => { e.stopPropagation(); editarTemporal(a); };
      celda(fila, "").append(abrir);
      [a.unidad, new Intl.NumberFormat("es-AR", {maximumFractionDigits:6}).format(a.cantidad),
       dinero(a.precio_unitario) + (a.precio_temporal ? " (estimado)" : ""), fechaPrecio(a), proveedorPrecio(a), dinero(a.subtotal)].forEach(v => celda(fila,v));
      $("resumen").append(fila);
    }
  } catch (e) { if (version === revision) { $("total").textContent = ""; $("aviso").textContent = e.message; } }
}
$("busqueda").oninput = mostrarCatalogo;
$("cancelar").onclick = () => { seleccionado = null; $("editor").hidden = true; };
$("editor").onsubmit = async e => {
  e.preventDefault(); if (seleccionado == null) return;
  $("guardar").disabled = true;
  try {
    const id = seleccionado;
    const respuesta = await api(`/${id}`, {method:"PATCH", body:JSON.stringify({precio_unitario:$("precio").value.trim() || null})});
    Object.assign(articulos.find(a => a.id === id), respuesta);
    $("editor").hidden = true; seleccionado = null;
    mostrarCatalogo(); mensaje("Precio de referencia guardado."); await calcular();
  } catch (e) { mensaje(e.message); }
  finally { $("guardar").disabled = false; }
};
$("filtros").onsubmit = e => { e.preventDefault(); calcular(); };
for (const id of ["fecha","obra","planilla","aprobadas"]) $(id).onchange = () => {
  if (id === "fecha") { temporales.clear(); $("temporal-dialogo").close(); }
  if (id === "fecha" || id === "obra") opcionesPlanillas(); invalidar();
};
async function iniciar() {
  if (!token) { location.replace("/app/"); return; }
  if (!roles.some(r => ["ADMINISTRADOR","EMPLEADO"].includes(r))) { mensaje("Esta sección es solo para empleados y administradores."); return; }
  $("contenido").hidden = false;
  try {
    [articulos, filtros] = await Promise.all([api(""), api("/filtros")]);
    for (const o of filtros.obras) $("obra").add(new Option(o.nombre,o.id));
    mostrarCatalogo(); opcionesPlanillas(); await calcular();
  } catch (e) { mensaje(e.message); }
}
function abrirCoincidencia(duda, indice, total) {
  const dialogo = $("coincidencia");
  const opciones = $("candidatos-precio");
  $("avance-precios").textContent = `${indice + 1} de ${total}`;
  $("nombre-precio-excel").textContent = duda.nombre;
  $("detalle-precio-excel").textContent = `${duda.unidad || "Sin unidad"} · ${duda.fecha} · ${dinero(duda.precio)} · ${duda.proveedor || "Sin proveedor"}`;
  $("nombre-editado-precio").value = "";
  opciones.replaceChildren();
  for (const candidato of duda.candidatos) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "articulo-candidato";
    input.value = candidato.id;
    input.disabled = !candidato.vinculable;
    label.append(input, ` ${candidato.nombre} · ${candidato.unidad || "Sin unidad"} · #${candidato.id}`);
    label.append(" · " + dinero(candidato.precio) + " · " + (candidato.fecha || "Sin fecha")
      + " · " + (candidato.proveedor || "Sin proveedor"));
    if (!candidato.vinculable) label.append(" · No se puede vincular con esta unidad o estado");
    opciones.append(label);
  }
  $("vincular-precio").disabled = true;
  opciones.onchange = () => { $("vincular-precio").disabled = !opciones.querySelector("input:checked"); };
  $("nuevo-precio").hidden = !duda.puede_crear;
  return new Promise(resolve => {
    dialogo.returnValue = "cancelar";
    dialogo.addEventListener("close", () => {
      const accion = dialogo.returnValue;
      const id = opciones.querySelector("input:checked")?.value;
      const nombre = $("nombre-editado-precio").value.trim();
      resolve(accion === "vincular" && id ? {destino: Number(id), nombre} :
        accion === "nuevo" ? {destino: "nuevo", nombre} : accion === "omitir" ? null : undefined);
    }, {once:true});
    dialogo.showModal();
  });
}

function base64Excel(archivo) {
  return new Promise((resolve, reject) => {
    const lector = new FileReader();
    lector.onload = () => resolve(lector.result.split(",", 2)[1]);
    lector.onerror = () => reject(Error("No se pudo abrir el Excel."));
    lector.readAsDataURL(archivo);
  });
}

$("importar-precios").onclick = () => $("excel-precios").click();
$("excel-precios").onchange = async () => {
  const archivo = $("excel-precios").files[0];
  $("excel-precios").value = "";
  if (!archivo) return;
  if (!archivo.name.toLowerCase().endsWith(".xlsx") || archivo.size > 8 * 1024 * 1024) {
    mensaje("Elegí un archivo .xlsx de hasta 8 MB.");
    return;
  }
  $("importar-precios").disabled = true;
  try {
    mensaje("Comparando el Excel con el catálogo…");
    const excel = await base64Excel(archivo);
    const revisar_exactos = $("revisar-exactos").checked;
    const previa = await api("/importar/revisar", {method:"POST", body:JSON.stringify({excel, revisar_exactos})});
    const decisiones = Object.create(null);
    for (const [indice, duda] of previa.dudas.entries()) {
      const decision = await abrirCoincidencia(duda, indice, previa.dudas.length);
      if (decision === undefined) { mensaje("Importación cancelada."); return; }
      decisiones[duda.clave] = decision;
    }
    const nuevos = previa.altas_sin_coincidencia + Object.values(decisiones).filter(d => d?.destino === "nuevo").length;
    const omitidos = Object.values(decisiones).filter(d => d === null).length;
    if (!window.confirm(`Filas aceptadas: ${previa.filas - omitidos}. Artículos nuevos: ${nuevos}. Omitidas: ${omitidos}. ¿Guardar la importación?`)) {
      mensaje("Importación cancelada."); return;
    }
    mensaje("Guardando la importación…");
    const r = await api("/importar/confirmar", {method:"POST",
      body:JSON.stringify({excel, revision:previa.revision, decisiones, revisar_exactos})});
    mensaje(`Importación terminada. Artículos nuevos: ${r.altas}. Precios guardados: ${r.precios}. Filas omitidas: ${r.omitidas}.` +
      (r.empates.length ? ` Revisá precios distintos de la misma fecha para: ${r.empates.join(", ")}.` : ""));
    try {
      articulos = await api("");
      seleccionado = null; $("editor").hidden = true;
      mostrarCatalogo(); await calcular();
    } catch {
      $("mensaje").textContent += " Volvé a abrir la pantalla para refrescar el catálogo.";
    }
  } catch (error) {
    mensaje(error.message);
  } finally {
    $("importar-precios").disabled = false;
  }
};


iniciar();
