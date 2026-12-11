const token = sessionStorage.getItem("token");
const usuario = JSON.parse(sessionStorage.getItem("usuario") || "{}");
const roles = (usuario.roles || []).map((rol) => rol.toUpperCase());

const contenido = document.getElementById("contenido");
const avisoAcceso = document.getElementById("acceso-denegado");
const formulario = document.getElementById("formulario-articulo");
const listaArticulos = document.getElementById("lista-articulos");
const mensaje = document.getElementById("mensaje");
const campoBusqueda = document.getElementById("busqueda-articulo");
const cantidadResultados = document.getElementById("cantidad-resultados");
const detalle = document.getElementById("detalle-articulo");

let articulos = [];
let articuloSeleccionado = null;
let articuloEnEdicion = null;

if (!token) {
  window.location.replace("/app/");
} else if (!roles.includes("ADMINISTRADOR") && !roles.includes("EMPLEADO")) {
  avisoAcceso.hidden = false;
} else {
  contenido.hidden = false;
  cargarArticulos();
}

async function llamarApi(url, opciones = {}) {
  const cabeceras = {
    Authorization: `Bearer ${token}`,
    ...(opciones.headers || {})
  };

  if (opciones.body) {
    cabeceras["Content-Type"] = "application/json";
  }

  const respuesta = await fetch(url, {
    ...opciones,
    headers: cabeceras
  });

  const texto = await respuesta.text();
  let datos = {};

  if (texto) {
    try {
      datos = JSON.parse(texto);
    } catch {
      throw new Error(
        "El servidor respondió con un error. Revisá la terminal de Uvicorn."
      );
    }
  }

  if (!respuesta.ok) {
    throw new Error(datos.detail || `Error ${respuesta.status}`);
  }

  return datos;
}

function mostrarMensaje(texto, esError = false) {
  mensaje.textContent = texto;
  mensaje.style.color = esError ? "#b42318" : "#276341";
}

function cerrarDetalle() {
  if (detalle.open) {
    detalle.close();
  }
}

function normalizar(texto) {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("es");
}

async function cargarArticulos() {
  try {
    const idSeleccionado = articuloSeleccionado?.id;
    articulos = await llamarApi("/administracion/articulos");
    mostrarArticulos();

    if (idSeleccionado) {
      const actualizado = articulos.find(
        (articulo) => articulo.id === idSeleccionado
      );

      if (actualizado) {
        seleccionarArticulo(actualizado);
      }
    }
  } catch (error) {
    mostrarMensaje(error.message, true);
  }
}

function mostrarArticulos() {
  listaArticulos.replaceChildren();

  const busqueda = normalizar(campoBusqueda.value.trim());
  const encontrados = articulos.filter((articulo) =>
    normalizar(articulo.nombre).includes(busqueda)
  );

  if (articulos.length === 0) {
    cantidadResultados.textContent = "Todavía no hay artículos cargados.";
    cerrarDetalle();
    return;
  }

  cantidadResultados.textContent =
    encontrados.length === 1
      ? "1 artículo"
      : `${encontrados.length} artículos`;

  if (encontrados.length === 0) {
    listaArticulos.textContent = "No se encontraron artículos.";
    cerrarDetalle();
    return;
  }

  encontrados.forEach((articulo) => {
    const boton = document.createElement("button");
    boton.type = "button";
    boton.className = "articulo";
    boton.textContent = articulo.nombre;

    if (articuloSeleccionado?.id === articulo.id) {
      boton.classList.add("seleccionado");
    }

    boton.addEventListener("click", () => seleccionarArticulo(articulo));
    listaArticulos.appendChild(boton);
  });
}

function seleccionarArticulo(articulo) {
  articuloSeleccionado = articulo;
  prepararNombresProveedor();

  document.getElementById("detalle-nombre").textContent = articulo.nombre;
  document.getElementById("detalle-unidad").textContent =
    `Unidad: ${articulo.unidad}`;
  document.getElementById("detalle-estado").textContent =
    articulo.activo ? "Estado: Activo" : "Estado: Inactivo";
  document.getElementById("detalle-observaciones").textContent =
    articulo.observaciones
      ? `Observaciones: ${articulo.observaciones}`
      : "Sin observaciones";

  document.getElementById("boton-cambiar-estado").textContent =
    articulo.activo ? "Desactivar" : "Activar";

  if (!detalle.open) {
    detalle.showModal();
  }
  mostrarArticulos();
}

const nombresProveedor = document.getElementById("nombres-proveedor");
const nombresProveedorForm = document.getElementById("nombres-proveedor-form");
const nombresProveedorFilas = document.getElementById("nombres-proveedor-filas");
const nombresProveedorMensaje = document.getElementById("nombres-proveedor-mensaje");
const nombresProveedorGuardar = document.getElementById("nombres-proveedor-guardar");
const nombresProveedorCancelar = document.getElementById("nombres-proveedor-cancelar");
let nombreProveedorEnEdicion = null;
let consultandoNombresProveedor = false;

function prepararNombresProveedor() {
  nombresProveedor.open = false;
  nombresProveedorForm.hidden = true;
  nombresProveedorFilas.replaceChildren();
  nombresProveedorMensaje.textContent = "";
  editarNombreProveedor();
}

function editarNombreProveedor(nombre) {
  nombresProveedorForm.reset();
  nombreProveedorEnEdicion = nombre?.id ?? null;
  nombresProveedorGuardar.textContent = nombre ? "Guardar cambios" : "Agregar nombre";
  nombresProveedorCancelar.hidden = !nombre;
  if (nombre) {
    nombresProveedorForm.elements.proveedor.value = nombre.proveedor_id;
    nombresProveedorForm.elements.descripcion.value = nombre.descripcion;
    nombresProveedorForm.elements.codigo.value = nombre.codigo || "";
    nombresProveedorForm.elements.descripcion.focus();
  }
}

function rutaNombresProveedor(articuloId) {
  return "/administracion/articulos/" + articuloId + "/nombres-proveedor";
}

async function cargarNombresProveedor(articuloId, mensaje = "") {
  const datos = await llamarApi(rutaNombresProveedor(articuloId));
  if (articuloSeleccionado?.id !== articuloId) return;
  nombresProveedorForm.elements.proveedor.replaceChildren(new Option("Elegí un proveedor", ""),
    ...datos.proveedores.map((p) => new Option(p.nombre + (p.activo ? "" : " (inactivo)"), p.id)));
  nombresProveedorFilas.replaceChildren();
  for (const nombre of datos.nombres) {
    const fila = nombresProveedorFilas.insertRow();
    for (const valor of [nombre.proveedor, nombre.descripcion, nombre.codigo || "—"]) {
      fila.insertCell().textContent = valor;
    }
    const acciones = fila.insertCell();
    const editar = document.createElement("button");
    editar.type = "button";
    editar.textContent = "Editar";
    editar.addEventListener("click", () => editarNombreProveedor(nombre));
    const quitar = document.createElement("button");
    quitar.type = "button";
    quitar.textContent = "Quitar";
    quitar.addEventListener("click", () => {
      if (!consultandoNombresProveedor && confirm("¿Quitar este nombre del proveedor?")) {
        ejecutarNombresProveedor(articuloId, async () => {
          await llamarApi(rutaNombresProveedor(articuloId) + "/" + nombre.id, {method: "DELETE"});
          await cargarNombresProveedor(articuloId, "Nombre quitado.");
        });
      }
    });
    acciones.append(editar, " ", quitar);
  }
  nombresProveedorForm.hidden = !datos.proveedores.length;
  nombresProveedorMensaje.textContent = mensaje || (datos.proveedores.length
    ? (datos.nombres.length ? "" : "Este artículo todavía no tiene nombres por proveedor.")
    : "Primero cargá un proveedor.");
  editarNombreProveedor();
}

async function ejecutarNombresProveedor(articuloId, tarea) {
  if (consultandoNombresProveedor) return;
  consultandoNombresProveedor = true;
  nombresProveedorGuardar.disabled = true;
  nombresProveedorMensaje.textContent = "Consultando…";
  try {
    await tarea();
  } catch (error) {
    if (articuloSeleccionado?.id === articuloId) nombresProveedorMensaje.textContent = error.message;
  } finally {
    consultandoNombresProveedor = false;
    nombresProveedorGuardar.disabled = false;
    const actual = articuloSeleccionado?.id;
    if (actual && actual !== articuloId && nombresProveedor.open && nombresProveedorForm.hidden) {
      ejecutarNombresProveedor(actual, () => cargarNombresProveedor(actual));
    }
  }
}

nombresProveedor.addEventListener("toggle", () => {
  const id = articuloSeleccionado?.id;
  if (nombresProveedor.open && id && nombresProveedorForm.hidden) {
    ejecutarNombresProveedor(id, () => cargarNombresProveedor(id));
  }
});
nombresProveedorCancelar.addEventListener("click", () => editarNombreProveedor());
nombresProveedorForm.addEventListener("submit", (evento) => {
  evento.preventDefault();
  const id = articuloSeleccionado?.id;
  if (!id) return;
  const nombreId = nombreProveedorEnEdicion;
  const {proveedor, descripcion, codigo} = nombresProveedorForm.elements;
  ejecutarNombresProveedor(id, async () => {
    await llamarApi(rutaNombresProveedor(id) + (nombreId ? "/" + nombreId : ""), {
      method: nombreId ? "PUT" : "POST",
      body: JSON.stringify({proveedor_id: Number(proveedor.value), descripcion: descripcion.value, codigo: codigo.value})
    });
    await cargarNombresProveedor(id, "Nombre guardado.");
  });
});

campoBusqueda.addEventListener("input", () => {
  articuloSeleccionado = null;
  cerrarDetalle();
  mostrarArticulos();
  listaArticulos.scrollTop = 0;
});

document
  .getElementById("boton-modificar")
  .addEventListener("click", () => {
    if (articuloSeleccionado) {
      editarArticulo(articuloSeleccionado);
    }
  });

document
  .getElementById("boton-cerrar-detalle")
  .addEventListener("click", cerrarDetalle);

detalle.addEventListener("click", (evento) => {
  if (evento.target === detalle) {
    cerrarDetalle();
  }
});

document
  .getElementById("boton-cambiar-estado")
  .addEventListener("click", () => {
    if (articuloSeleccionado) {
      cambiarEstado(articuloSeleccionado);
    }
  });

function editarArticulo(articulo) {
  cerrarDetalle();
  articuloEnEdicion = articulo.id;

  formulario.elements.nombre.value = articulo.nombre || "";
  formulario.elements.unidad.value = articulo.unidad || "";
  formulario.elements.observaciones.value =
    articulo.observaciones || "";

  document.getElementById("titulo-formulario").textContent =
    "Modificar artículo";
  document.getElementById("boton-guardar").textContent =
    "Guardar cambios";
  document.getElementById("boton-cancelar").hidden = false;

  formulario.scrollIntoView({ behavior: "smooth", block: "start" });
}

function cancelarEdicion() {
  articuloEnEdicion = null;
  formulario.reset();

  document.getElementById("titulo-formulario").textContent =
    "Agregar un artículo";
  document.getElementById("boton-guardar").textContent =
    "Guardar artículo";
  document.getElementById("boton-cancelar").hidden = true;
}

document
  .getElementById("boton-cancelar")
  .addEventListener("click", cancelarEdicion);

formulario.addEventListener("submit", async (evento) => {
  evento.preventDefault();

  const botonGuardar = document.getElementById("boton-guardar");
  const estabaEditando = Boolean(articuloEnEdicion);

  const datos = {
    nombre: formulario.elements.nombre.value.trim(),
    unidad: formulario.elements.unidad.value,
    observaciones:
      formulario.elements.observaciones.value.trim() || null
  };

  const url = estabaEditando
    ? `/administracion/articulos/${articuloEnEdicion}`
    : "/administracion/articulos";

  const metodo = estabaEditando ? "PUT" : "POST";

  botonGuardar.disabled = true;
  botonGuardar.textContent = "Guardando...";

  try {
    await llamarApi(url, {
      method: metodo,
      body: JSON.stringify(datos)
    });

    cancelarEdicion();
    articuloSeleccionado = null;
    cerrarDetalle();

    mostrarMensaje(
      estabaEditando
        ? "Artículo modificado correctamente."
        : "Artículo creado correctamente."
    );

    await cargarArticulos();
  } catch (error) {
    mostrarMensaje(error.message, true);
  } finally {
    botonGuardar.disabled = false;
    botonGuardar.textContent = articuloEnEdicion
      ? "Guardar cambios"
      : "Guardar artículo";
  }
});

async function cambiarEstado(articulo) {
  const accion = articulo.activo ? "desactivar" : "activar";

  if (!window.confirm(`¿Querés ${accion} "${articulo.nombre}"?`)) {
    return;
  }

  try {
    await llamarApi(`/administracion/articulos/${articulo.id}/estado`, {
      method: "PATCH",
      body: JSON.stringify({ activo: !articulo.activo })
    });

    mostrarMensaje(
      `Artículo ${accion === "activar" ? "activado" : "desactivado"}.`
    );

    await cargarArticulos();
  } catch (error) {
    mostrarMensaje(error.message, true);
  }
}

{
  const abrirComparacion = document.getElementById("comparar-articulos");
  const dialogo = document.getElementById("comparacion-articulos");
  const buscador = document.getElementById("buscar-comparacion");
  const estado = document.getElementById("estado-comparacion");
  const lista = document.getElementById("pares-comparacion");
  const navegar = document.getElementById("navegar-comparacion");
  const tamano = 30;
  let pares = [], pagina = 0;
  abrirComparacion.hidden = !roles.includes("ADMINISTRADOR");

  function boton(texto, accion) {
    const elemento = document.createElement("button");
    elemento.type = "button";
    elemento.textContent = texto;
    elemento.onclick = accion;
    return elemento;
  }

  function descripcion(articulo) {
    return "#" + articulo.id + " " + articulo.nombre + " · " + (articulo.unidad || "Sin unidad")
      + " · " + articulo.solicitudes + " solicitudes"
      + (articulo.precio == null ? " · Sin precio" : " · $ " + articulo.precio + " · " + (articulo.fecha || "Sin fecha"))
      + (articulo.proveedor ? " · " + articulo.proveedor : "") + (articulo.activo ? "" : " · Inactivo");
  }

  async function unificar(conservar, borrar, control) {
    const unidadesDistintas = normalizar(conservar.unidad || "").trim() !== normalizar(borrar.unidad || "").trim();
    const pregunta = "¿Conservar " + descripcion(conservar) + " y borrar " + descripcion(borrar) + "?\n\n"
      + "Todas las solicitudes pasarán al artículo definitivo y quedará el precio de referencia más reciente."
      + (unidadesDistintas ? "\nLas unidades difieren. Confirmá solo si las cantidades se pueden conservar tal cual." : "");
    if (!window.confirm(pregunta)) return;
    const acciones = [...lista.querySelectorAll("button"), ...navegar.querySelectorAll("button")];
    const controlesActivos = acciones.filter(b => !b.disabled);
    controlesActivos.forEach(b => b.disabled = true);
    buscador.disabled = true;
    control.textContent = "Unificando…";
    try {
      const resultado = await llamarApi("/administracion/articulos/unificar", {
        method: "POST", body: JSON.stringify({conservar: conservar.id, borrar: borrar.id, unidad_confirmada: unidadesDistintas}),
      });
      await Promise.all([cargarComparacion(), cargarArticulos()]);
      mostrarMensaje("Artículo unificado. Solicitudes reasignadas: " + resultado.solicitudes + ".");
      estado.textContent = "Solicitudes reasignadas: " + resultado.solicitudes + ". " + estado.textContent;
    } catch (error) {
      estado.textContent = error.message;
      control.textContent = "Conservar #" + conservar.id;
    } finally {
      buscador.disabled = false;
      controlesActivos.forEach(b => b.disabled = false);
    }
  }

  function renderizar() {
    lista.replaceChildren();
    navegar.replaceChildren();
    const consulta = normalizar(buscador.value.trim());
    const encontrados = pares.filter(({a,b}) => normalizar(descripcion(a) + " " + descripcion(b)).includes(consulta));
    estado.textContent = encontrados.length ? encontrados.length + " coincidencias." : "No se encontraron coincidencias.";
    for (const {a,b,exacta} of encontrados.slice(pagina*tamano,(pagina+1)*tamano)) {
      const fila = document.createElement("div");
      fila.className = "bloque";
      const nombres = document.createElement("p");
      nombres.textContent = (exacta ? "Iguales" : "Parecidos") + " · " + descripcion(a) + " / " + descripcion(b);
      fila.append(nombres);
      for (const [conservar,borrar] of [[a,b],[b,a]]) {
        const control = boton("Conservar #" + conservar.id, () => unificar(conservar,borrar,control));
        control.disabled = !conservar.activo;
        fila.append(control);
      }
      lista.append(fila);
    }
    if (encontrados.length > tamano) {
      const anterior = boton("Anterior", () => { pagina--; renderizar(); });
      const siguiente = boton("Siguiente", () => { pagina++; renderizar(); });
      anterior.disabled = pagina === 0;
      siguiente.disabled = (pagina+1)*tamano >= encontrados.length;
      navegar.append(anterior, siguiente);
    }
  }

  async function cargarComparacion() {
    lista.replaceChildren();
    navegar.replaceChildren();
    estado.textContent = "Buscando coincidencias…";
    pares = await llamarApi("/administracion/articulos/comparar");
    pagina = 0;
    renderizar();
  }

  buscador.oninput = () => { pagina = 0; renderizar(); };
  abrirComparacion.onclick = async () => {
    dialogo.showModal();
    try { await cargarComparacion(); }
    catch (error) { estado.textContent = error.message; }
  };
}
