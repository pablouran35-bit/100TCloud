const token = sessionStorage.getItem("token");

const pestanaSolicitudes =
  document.getElementById("pestana-solicitudes");

const pestanaTareas =
  document.getElementById("pestana-tareas");

const pestanaDiaCompras =
  document.getElementById("pestana-dia-compras");

const listaPlanillas =
  document.getElementById("lista-planillas-compra");

const listaSolicitudes =
  document.getElementById("lista-solicitudes-compra");

const listaTareas =
  document.getElementById("lista-tareas-compra");

const listaDiaCompras =
  document.getElementById("lista-dia-compras");

const dialogoSolicitud =
  document.getElementById("dialogo-solicitud-compra");

const dialogoTarea =
  document.getElementById("dialogo-tarea-compra");

const formularioSolicitud =
  document.getElementById("formulario-solicitud-compra");

const formularioTarea =
  document.getElementById("formulario-tarea-compra");


let estadosSolicitud = [];
let proveedores = [];
let planillas = [];
let tareas = [];
let diaCompras = null;

let planillaActual = null;
let solicitudActual = null;
const opcionRetiro = "REGISTRAR RETIRO PARCIAL";
const selectorGestion = document.getElementById("estado-solicitud-compra");
const campoRetiro = document.getElementById("cantidad-retiro");
const etiquetaRetiro = campoRetiro.closest("label");

selectorGestion.addEventListener("change", () => {
  const esRetiro = selectorGestion.value === opcionRetiro;
  etiquetaRetiro.hidden = !esRetiro;
  campoRetiro.required = esRetiro;
});
let tareaActual = null;


if (!token) {
  window.location.replace("/app/");
} else {
  iniciar();
}


async function llamarApi(url, opciones = {}) {
  return window.offline100t.solicitarApi(
    url,
    opciones,
    token
  );
}


function mensaje(id, texto, error = false) {
  const elemento = document.getElementById(id);

  if (!elemento) {
    return;
  }

  elemento.textContent = texto;
  elemento.style.color = error ? "#b42318" : "";
}


function fechaLegible(valor) {
  if (!valor) return "Sin fecha";

  const fecha = new Date(
    `${String(valor).slice(0, 10)}T12:00:00`
  );

  return new Intl.DateTimeFormat("es-AR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  }).format(fecha);
}


function normalizar(valor) {
  return (valor || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("es");
}


/* ==========================================================
   INICIO
   ========================================================== */

async function iniciar() {
  try {

    const inicial =
      await llamarApi("/compras/inicial");

    estadosSolicitud =
      inicial.estados_solicitud || [];

    proveedores =
      inicial.proveedores || [];


    const selectorEstado =
      document.getElementById(
        "estado-solicitud-compra"
      );


    if (selectorEstado) {

      estadosSolicitud.forEach((estado) => {

        const opcion =
          document.createElement("option");

        opcion.value = estado;
        opcion.textContent = estado;

        selectorEstado.appendChild(
          opcion
        );
      });

    }


    const selectorProveedor =
      document.getElementById(
        "proveedor-solicitud-compra"
      );


    if (selectorProveedor) {

      const sinProveedor =
        document.createElement("option");

      sinProveedor.value = "";

      sinProveedor.textContent =
        "Sin proveedor asignado";

      selectorProveedor.appendChild(
        sinProveedor
      );


      proveedores.forEach((proveedor) => {

        const opcion =
          document.createElement("option");

        opcion.value = proveedor.id;
        opcion.textContent = proveedor.nombre;

        selectorProveedor.appendChild(
          opcion
        );

      });

    }


    await Promise.all([
      cargarPlanillas(),
      cargarTareas(),
      cargarDiaCompras()
    ]);

  } catch (error) {

    mensaje(
      "mensaje-planillas-compra",
      error.message,
      true
    );

    mensaje(
      "mensaje-tareas-compra",
      error.message,
      true
    );

    mensaje(
      "mensaje-dia-compras",
      error.message,
      true
    );

  }
}


/* ==========================================================
   PESTAÑAS
   ========================================================== */

function mostrarPestana(nombre) {

  const verSolicitudes =
    nombre === "solicitudes";

  const verTareas =
    nombre === "tareas";

  const verDiaCompras =
    nombre === "dia-compras";


  const seccionSolicitudes =
    document.getElementById(
      "seccion-solicitudes"
    );

  const seccionTareas =
    document.getElementById(
      "seccion-tareas"
    );

  const seccionDiaCompras =
    document.getElementById(
      "seccion-dia-compras"
    );


  if (seccionSolicitudes) {

    seccionSolicitudes.hidden =
      !verSolicitudes;

  }


  if (seccionTareas) {

    seccionTareas.hidden =
      !verTareas;

  }


  if (seccionDiaCompras) {

    seccionDiaCompras.hidden =
      !verDiaCompras;

  }


  if (pestanaSolicitudes) {

    pestanaSolicitudes.classList.toggle(
      "activa",
      verSolicitudes
    );

  }


  if (pestanaTareas) {

    pestanaTareas.classList.toggle(
      "activa",
      verTareas
    );

  }


  if (pestanaDiaCompras) {

    pestanaDiaCompras.classList.toggle(
      "activa",
      verDiaCompras
    );

  }


  /*
   * Al entrar al Día de Compras
   * actualizamos nuevamente la información.
   */

  if (verDiaCompras) {

    cargarDiaCompras();

  }

}


/* ----------------------------------------------------------
   BOTÓN SOLICITUDES
   ---------------------------------------------------------- */

if (pestanaSolicitudes) {

  pestanaSolicitudes.addEventListener(
    "click",
    function () {

      mostrarPestana(
        "solicitudes"
      );

    }
  );

}


/* ----------------------------------------------------------
   BOTÓN TAREAS
   ---------------------------------------------------------- */

if (pestanaTareas) {

  pestanaTareas.addEventListener(
    "click",
    function () {

      mostrarPestana(
        "tareas"
      );

    }
  );

}


/* ----------------------------------------------------------
   BOTÓN DÍA DE COMPRAS
   ---------------------------------------------------------- */

if (pestanaDiaCompras) {

  pestanaDiaCompras.addEventListener(
    "click",
    function () {

      console.log(
        "100T: botón Día de Compras presionado"
      );

      mostrarPestana(
        "dia-compras"
      );

    }
  );

} else {

  console.error(
    "100T: NO se encontró el botón #pestana-dia-compras"
  );

}


/* ==========================================================
   SOLICITUDES / PLANILLAS
   ========================================================== */

const borradoresCompras = new Map();

async function cargarPlanillas() {
  try {
    planillas = await llamarApi("/compras/solicitudes-por-planilla");
    mostrarPlanillas();
  } catch (error) {
    mensaje("mensaje-planillas-compra", error.message, true);
  }
}

function mostrarPlanillas() {
  const buscar = normalizar(document.getElementById("buscar-planilla-compra").value.trim());
  const encontradas = planillas.filter(s => normalizar(
    [s.planilla_id, s.obra, s.producto, s.proveedor, s.estado, s.observaciones].filter(Boolean).join(" ")
  ).includes(buscar));
  document.getElementById("cantidad-planillas-compra").textContent =
    encontradas.length === 1 ? "1 solicitud" : `${encontradas.length} solicitudes`;
  if (!encontradas.length) {
    listaPlanillas.textContent = buscar ? "No hay coincidencias." : "No hay solicitudes para gestionar.";
    return;
  }
  tabla100t.mostrar(listaPlanillas, ["Fecha", "Cantidad", "Detalle", "Obra", "Observaciones",
    "Estado", "Proveedor", "Área", "Planilla", "Retirado", "Entregado", "Acciones"], encontradas, filaCompraEditable);
}

function filaCompraEditable(s) {
  const actual = { estado: s.estado || "", proveedor_id: s.proveedor_id ?? null, observaciones: s.observaciones ?? null };
  const puedeEditar = !s.seguimiento && Boolean(estadosSolicitud.length);
  const acciones = document.createElement("div");
  const aviso = document.createElement("small");
  aviso.setAttribute("role", "status");
  const planilla = tabla100t.accion(String(s.planilla_id), () => abrirPlanilla(s.planilla_id));
  planilla.dataset.orden = s.planilla_id;
  const otros = tabla100t.accion("Más acciones", async boton => {
    try {
      const nueva = await llamarApi(`/compras/planillas/${s.planilla_id}`);
      const solicitud = nueva.solicitudes.find(item => String(item.id) === String(s.id));
      if (!solicitud) throw new Error("La solicitud ya no está disponible para gestionar.");
      planillaActual = nueva;
      abrirSolicitud(solicitud, boton);
    } catch (error) { aviso.textContent = error.message; }
  });
  let estado = s.estado || "Pendiente de compra";
  let proveedor = s.proveedor || "";
  let observaciones = s.observaciones || "";
  if (puedeEditar) {
    const borrador = borradoresCompras.get(s.id);
    const previo = borrador?.anterior || actual;
    estado = document.createElement("select");
    proveedor = document.createElement("select");
    observaciones = document.createElement("textarea");
    estado.setAttribute("aria-label", "Estado de " + s.producto);
    proveedor.setAttribute("aria-label", "Proveedor de " + s.producto);
    observaciones.setAttribute("aria-label", "Observaciones de " + s.producto);
    observaciones.maxLength = 4000;
    observaciones.rows = 2;
    estado.add(new Option("Elegí estado", ""));
    for (const e of estadosSolicitud) estado.add(new Option(e, e));
    if (previo.estado && !estadosSolicitud.includes(previo.estado)) estado.add(new Option(previo.estado, previo.estado));
    proveedor.add(new Option("Sin proveedor", ""));
    for (const p of proveedores) proveedor.add(new Option(p.nombre, p.id));
    if (previo.proveedor_id && !proveedores.some(p => p.id === previo.proveedor_id)) {
      proveedor.add(new Option(s.proveedor || "Proveedor inactivo", previo.proveedor_id));
    }
    estado.value = borrador?.estado ?? (previo.estado || "PENDIENTE DE COMPRA");
    proveedor.value = borrador?.proveedor ?? (previo.proveedor_id || "");
    observaciones.value = borrador?.observaciones ?? (previo.observaciones || "");
    const guardar = tabla100t.accion("Guardar", async () => {
      if (!estadosSolicitud.includes(estado.value)) {
        aviso.textContent = "Elegí un estado válido.";
        return;
      }
      guardar.disabled = estado.disabled = proveedor.disabled = observaciones.disabled = true;
      try {
        const resultado = await llamarApi(`/compras/planillas/${s.planilla_id}/solicitudes/${s.id}`, {
          method: "PUT",
          body: JSON.stringify({estado: estado.value, proveedor_id: proveedor.value ? Number(proveedor.value) : null,
            observaciones: observaciones.value.trim() || null, anterior: previo})
        });
        borradoresCompras.delete(s.id);
        await Promise.all([cargarPlanillas(), cargarDiaCompras()]);
        mensaje("mensaje-planillas-compra", resultado.mensaje || "Solicitud guardada.");
      } catch (error) {
        aviso.textContent = error.message;
        estado.disabled = proveedor.disabled = observaciones.disabled = guardar.disabled = false;
      }
    });
    guardar.disabled = !borrador;
    const editar = () => {
      borradoresCompras.set(s.id, { anterior: previo, estado: estado.value, proveedor: proveedor.value,
        observaciones: observaciones.value });
      guardar.disabled = false;
      aviso.textContent = "";
    };
    estado.addEventListener("change", editar);
    proveedor.addEventListener("change", editar);
    observaciones.addEventListener("input", editar);
    const descartar = tabla100t.accion("Descartar cambios", () => {
      borradoresCompras.delete(s.id);
      cargarPlanillas();
    });
    descartar.hidden = !borrador;
    for (const campo of [estado, proveedor, observaciones]) campo.addEventListener("input", () => { descartar.hidden = false; });
    acciones.append(guardar, descartar);
  }
  acciones.append(otros, aviso);
  return [{texto: fechaLegible(s.fecha_planilla), orden: s.fecha_planilla}, Number(s.cantidad),
    [s.producto, s.unidad].filter(Boolean).join(" · "), s.obra, observaciones, estado, proveedor,
    s.area, planilla, Number(s.retirada ?? 0), Number(s.entregada ?? 0), acciones];
}

document.getElementById("buscar-planilla-compra").addEventListener("input", mostrarPlanillas);


async function abrirPlanilla(planillaId) {

  try {

    planillaActual =
      await llamarApi(
        `/compras/planillas/${planillaId}`
      );


    document.getElementById(
      "titulo-planilla-compra"
    ).textContent =
      `Planilla N.º ${planillaActual.id} · ${planillaActual.obra}`;


    document.getElementById(
      "fecha-planilla-compra"
    ).textContent =
      `Próxima compra: ${fechaLegible(
        planillaActual.fecha_compra
      )}`;


    mostrarSolicitudes();


    document.getElementById(
      "vista-planillas"
    ).hidden = true;


    document.getElementById(
      "vista-solicitudes"
    ).hidden = false;

  } catch (error) {

    mensaje(
      "mensaje-planillas-compra",
      error.message,
      true
    );

  }

}


function solicitudPendienteDeDecision(s) {
  return ['', 'PENDIENTE DE COMPRA', 'SOLICITADO', 'PENDIENTE'].includes(String(s.estado || '').trim().toUpperCase());
}
function mostrarSolicitudes() {
  const pendientes = planillaActual.solicitudes.filter(s => solicitudPendienteDeDecision(s) || s.seguimiento || s.estado === "COMPRADO A RETIRAR");
  prepararLote();

  listaSolicitudes.replaceChildren();


  if (!pendientes.length) {

    listaSolicitudes.textContent =
      "Esta planilla ya no tiene solicitudes por resolver.";

    return;

  }


  tabla100t.mostrar(listaSolicitudes,
    ["Fecha", "Cantidad", "Detalle", "Obra", "Observaciones", "Estado", "Proveedor", "Selección", "Acciones"],
    pendientes, s => {
      const casilla = document.createElement("input");
      casilla.type = "checkbox";
      casilla.value = s.id;
      casilla.checked = seleccionCompras.has(s.id);
      casilla.setAttribute("aria-label", `Seleccionar ${s.producto}`);
      casilla.addEventListener("change", () => {
        if (casilla.checked) seleccionCompras.add(s.id); else seleccionCompras.delete(s.id);
        actualizarSeleccionCompras();
      });
      return [{texto: fechaLegible(planillaActual.fecha_compra), orden: planillaActual.fecha_compra},
        Number(s.cantidad), s.producto, planillaActual.obra, s.observaciones, s.estado, s.proveedor,
        solicitudPendienteDeDecision(s) ? casilla : "", tabla100t.accion("Gestionar", boton => abrirSolicitud(s, boton))];
    });
}


/* ==========================================================
   DÍA DE COMPRAS
   ========================================================== */

async function cargarDiaCompras() {

  if (!listaDiaCompras) {

    console.error(
      "100T: NO se encontró #lista-dia-compras"
    );

    return;

  }


  listaDiaCompras.textContent =
    "Cargando Día de Compras...";


  try {

    diaCompras =
      await llamarApi(
        "/compras/dia-compras"
      );


    console.log(
      "100T: datos Día de Compras:",
      diaCompras
    );


    mostrarDiaCompras();

  } catch (error) {

    console.error(
      "100T: error cargando Día de Compras:",
      error
    );


    listaDiaCompras.replaceChildren();

    mensaje(
      "mensaje-dia-compras",
      error.message,
      true
    );

  }

}


function mostrarDiaCompras() {

  if (!listaDiaCompras) {
    return;
  }


  listaDiaCompras.replaceChildren();


  mensaje(
    "mensaje-dia-compras",
    ""
  );


  if (!diaCompras) {

    listaDiaCompras.textContent =
      "No hay información del Día de Compras.";

    return;

  }


  const titulo =
    document.getElementById(
      "titulo-dia-compras"
    );


  if (titulo) {

    titulo.textContent =
      `🛒 Día de Compras · ${fechaLegible(
        diaCompras.fecha_compra
      )}`;

  }


  const solicitudes =
    Array.isArray(
      diaCompras.solicitudes
    )
      ? diaCompras.solicitudes
      : [];


  const cantidad =
    document.getElementById(
      "cantidad-dia-compras"
    );


  if (cantidad) {

    cantidad.textContent =
      solicitudes.length === 1
        ? "1 solicitud"
        : `${solicitudes.length} solicitudes`;

  }


  if (!solicitudes.length) {

    listaDiaCompras.textContent =
      "No hay solicitudes correspondientes a este Día de Compras.";

    return;

  }


  tabla100t.mostrar(listaDiaCompras,
    ["Fecha", "Cantidad", "Detalle", "Obra", "Observaciones", "Estado", "Proveedor", "Área", "Planilla", "Último cambio"],
    solicitudes, s => [
      {texto: fechaLegible(s.fecha_planilla), orden: s.fecha_planilla}, Number(s.cantidad), s.producto,
      s.obra, s.observaciones, s.estado, s.proveedor, s.area, s.planilla_id,
      {texto: s.ultima_modificacion, orden: s.ultima_modificacion_orden}
    ]);
}


/* ==========================================================
   HISTORIAL
   ========================================================== */

function mostrarHistorial(
  idLista,
  registros
) {

  const lista =
    document.getElementById(
      idLista
    );

  lista.replaceChildren();


  if (!registros.length) {

    const item =
      document.createElement("li");

    item.textContent =
      "No hay movimientos registrados.";

    lista.appendChild(
      item
    );

    return;

  }


  registros.forEach(
    (registro) => {

      const item =
        document.createElement("li");

      item.className =
        "registro";


      const estado =
        document.createElement("strong");

      estado.textContent =
        registro.estado;


      const quien =
        document.createElement("small");

      quien.textContent =
        `${registro.fecha_hora} · ${registro.usuario}`;


      const observaciones =
        document.createElement("small");

      observaciones.textContent =
        registro.observaciones ||
        "Sin observaciones";


      item.append(
        estado,
        quien,
        observaciones
      );


      lista.appendChild(
        item
      );

    }
  );

}


/* ==========================================================
   GESTIÓN DE SOLICITUD
   ========================================================== */

function abrirSolicitud(solicitud, boton) {
  prepararCompraParcial(solicitud);
  cargarPrecioReal(solicitud.id);

  solicitudActual =
    solicitud;


  document.getElementById(
    "titulo-solicitud-compra"
  ).textContent =
    `Gestionar solicitud N.º ${solicitud.id}`;


  document.getElementById(
    "datos-solicitud-compra"
  ).textContent =
    `${solicitud.cantidad} · ${solicitud.producto} · Planilla ${planillaActual.id} · ${planillaActual.obra}` +
    (solicitud.seguimiento
      ? ` · Retirado: ${solicitud.retirada} · En proveedor: ${(solicitud.cantidad - solicitud.retirada).toLocaleString("es-AR")} · Entregado: ${solicitud.entregada} · Pendiente en obra: ${(solicitud.cantidad - solicitud.entregada).toLocaleString("es-AR")}`
      : "");


  const selectorEstado =
    document.getElementById(
      "estado-solicitud-compra"
    );


  if (
    ![...selectorEstado.options]
      .some(
        (opcion) =>
          opcion.value ===
          solicitud.estado
      )
  ) {

    const opcionExistente =
      document.createElement("option");

    opcionExistente.value =
      solicitud.estado;

    opcionExistente.textContent =
      solicitud.estado;

    selectorEstado.appendChild(
      opcionExistente
    );

  }


  selectorEstado.querySelector('[data-retiro]')?.remove();
  for (const opcion of selectorEstado.options) {
    opcion.disabled = Boolean(solicitud.seguimiento) && opcion.value !== solicitud.estado;
  }
  if (solicitud.retirada != null && Number(solicitud.cantidad) > Number(solicitud.retirada)) {
    const opcion = new Option("Comprado · Registrar retiro parcial", opcionRetiro);
    opcion.dataset.retiro = "true";
    selectorEstado.add(opcion);
  }
  selectorEstado.value = solicitud.seguimiento && selectorEstado.querySelector('[data-retiro]')
    ? opcionRetiro : solicitud.estado;
  campoRetiro.value = "";
  selectorEstado.dispatchEvent(new Event("change"));


  document.getElementById(
    "proveedor-solicitud-compra"
  ).value =
    solicitud.proveedor_id || "";


  document.getElementById(
    "observaciones-solicitud-compra"
  ).value =
    solicitud.observaciones;


  mensaje(
    "mensaje-guardar-solicitud",
    ""
  );


  mostrarHistorial(
    "historial-solicitud-compra",
    solicitud.historial
  );


  let fotos=document.getElementById('fotos-referencia-compra');
  if(!fotos){fotos=document.createElement('a');fotos.id='fotos-referencia-compra';fotos.textContent='Ver fotos de referencia del pedido';dialogoSolicitud.append(fotos);}
  fotos.href='/app/fotos_solicitud.html?solicitud='+encodeURIComponent(solicitud.id)+'&volver=compras';
  tabla100t.editar(dialogoSolicitud, boton);

}


formularioSolicitud.addEventListener(
  "submit",
  async (evento) => {

    evento.preventDefault();


    if (
      !solicitudActual ||
      !planillaActual
    ) {
      return;
    }


    const boton =
      document.getElementById(
        "boton-guardar-solicitud"
      );


    const estadoNuevo =
      document.getElementById(
        "estado-solicitud-compra"
      ).value;


    const proveedorNuevo =
      Number(
        document.getElementById(
          "proveedor-solicitud-compra"
        ).value
      ) || null;


    const observacionesNuevas =
      document
        .getElementById(
          "observaciones-solicitud-compra"
        )
        .value
        .trim() || null;


    const estadoAnterior =
      solicitudActual.estado || "";


    const proveedorAnterior =
      solicitudActual.proveedor_id || null;


    const observacionesAnteriores =
      solicitudActual.observaciones || null;


    boton.disabled = true;


    try {

      if (estadoNuevo === opcionRetiro) {
        if (!proveedorNuevo) throw new Error("Elegí el proveedor de la compra.");
        const cantidad = campoRetiro.value.trim().replace(",", ".");
        if (!/^\d+(?:\.\d+)?$/.test(cantidad) || Number(cantidad) <= 0) {
          throw new Error("Ingresá una cantidad positiva para el retiro.");
        }
        const idPlanilla = planillaActual.id;
        const resultado = await llamarApi(
          `/compras/planillas/${idPlanilla}/solicitudes/${solicitudActual.id}/retiros`,
          {
            method: "POST",
            body: JSON.stringify({
              cantidad, retirada_anterior: solicitudActual.retirada,
              estado_anterior: estadoAnterior, proveedor_id: proveedorNuevo,
              observaciones: observacionesNuevas,
            }),
          }
        );
        dialogoSolicitud.close();
        planillaActual = await llamarApi(`/compras/planillas/${idPlanilla}`);
        mostrarSolicitudes();
        await Promise.all([cargarPlanillas(), cargarTareas(), cargarDiaCompras()]);
        mensaje("mensaje-solicitudes-compra", resultado.mensaje);
        return;
      }

      const estaOffline =
        !navigator.onLine;


      if (estaOffline) {

        const proveedorCambio =
          proveedorNuevo !==
          proveedorAnterior;


        const observacionesCambio =
          (observacionesNuevas || null) !==
          (observacionesAnteriores || null);


        if (
          proveedorCambio ||
          observacionesCambio
        ) {

          throw new Error(
            "Sin conexión solo se puede modificar el estado de la solicitud. " +
            "El proveedor y las observaciones deben modificarse cuando vuelva la conexión."
          );

        }


        if (
          estadoNuevo ===
          estadoAnterior
        ) {

          throw new Error(
            "No hay ningún cambio de estado para guardar."
          );

        }


        const resultado =
          await llamarApi(
            `/compras/planillas/${planillaActual.id}/solicitudes/${solicitudActual.id}/estado`,
            {
              method: "PATCH",

              body: JSON.stringify({
                estado: estadoNuevo,

                estado_anterior:
                  estadoAnterior,
              }),

            }
          );


        solicitudActual.estado =
          estadoNuevo;


        const nuevoRegistro = {

          fecha_hora:
            "Pendiente de sincronización",

          estado:
            estadoNuevo,

          usuario:
            "Este dispositivo",

          observaciones:
            solicitudActual.observaciones ||
            "",

        };


        if (
          !Array.isArray(
            solicitudActual.historial
          )
        ) {

          solicitudActual.historial =
            [];

        }


        solicitudActual.historial.push(
          nuevoRegistro
        );


        document.getElementById(
          "estado-solicitud-compra"
        ).value =
          estadoNuevo;


        mostrarHistorial(
          "historial-solicitud-compra",
          solicitudActual.historial
        );


        mostrarSolicitudes();


        dialogoSolicitud.close();


        mensaje(
          "mensaje-solicitudes-compra",

          resultado &&
          resultado.pendiente
            ? resultado.mensaje
            : "Estado actualizado localmente. Quedará pendiente de sincronización."
        );


        return;

      }


      const resultado =
        await llamarApi(
          `/compras/planillas/${planillaActual.id}/solicitudes/${solicitudActual.id}`,
          {
            method: "PUT",

            body: JSON.stringify({

              estado:
                estadoNuevo,

              proveedor_id:
                proveedorNuevo,

              observaciones:
                observacionesNuevas,

            }),

          }
        );


      planillaActual =
        await llamarApi(
          `/compras/planillas/${planillaActual.id}`
        );


      await cargarPlanillas();


      mostrarSolicitudes();


      /*
       * Actualizamos también el Día de Compras
       * porque el estado puede haber cambiado.
       */

      await cargarDiaCompras();


      dialogoSolicitud.close();


      mensaje(
        "mensaje-solicitudes-compra",

        resultado.pendiente
          ? resultado.mensaje
          : "Solicitud actualizada; el cambio quedó en su historial."
      );


    } catch (error) {

      mensaje(
        "mensaje-guardar-solicitud",
        error.message,
        true
      );


    } finally {

      boton.disabled =
        false;

    }

  }
);


/* ==========================================================
   VOLVER A PLANILLAS
   ========================================================== */

document
  .getElementById(
    "volver-planillas-compra"
  )
  .addEventListener(
    "click",
    async () => {

      document.getElementById(
        "vista-solicitudes"
      ).hidden = true;


      document.getElementById(
        "vista-planillas"
      ).hidden = false;


      await cargarPlanillas();

    }
  );


/* ==========================================================
   TAREAS
   ========================================================== */

async function cargarTareas() {

  listaTareas.textContent =
    "Cargando tareas...";


  try {

    tareas =
      await llamarApi(
        "/compras/tareas"
      );


    mostrarTareas();

  } catch (error) {

    listaTareas.replaceChildren();

    mensaje(
      "mensaje-tareas-compra",
      error.message,
      true
    );

  }

}


function mostrarTareas() {

  listaTareas.replaceChildren();

  mensaje(
    "mensaje-tareas-compra",
    ""
  );


  const buscar =
    normalizar(
      document
        .getElementById(
          "buscar-tarea-compra"
        )
        .value
        .trim()
    );


  const encontradas =
    tareas.filter(
      (tarea) =>
        normalizar(
          `${tarea.descripcion} ${tarea.solicitante} ${tarea.estado}`
        ).includes(buscar)
    );


  document.getElementById(
    "cantidad-tareas-compra"
  ).textContent =
    encontradas.length === 1
      ? "1 tarea pendiente"
      : `${encontradas.length} tareas pendientes`;


  if (!encontradas.length) {

    listaTareas.textContent =
      tareas.length
        ? "No hay coincidencias."
        : "No hay tareas pendientes o en proceso.";

    return;

  }


  encontradas.forEach((tarea) => {

    const boton =
      document.createElement("button");

    boton.type = "button";
    boton.className = "item";


    const descripcion =
      document.createElement("strong");

    descripcion.textContent =
      tarea.descripcion;


    const detalle =
      document.createElement("small");

    detalle.textContent =
      `Tarea N.º ${tarea.id} · ${tarea.solicitante} · ${fechaLegible(tarea.fecha_solicitud)}`;


    const estado =
      document.createElement("span");

    estado.className =
      "estado";

    estado.dataset.estado =
      tarea.estado;

    estado.textContent =
      tarea.estado;


    boton.append(
      descripcion,
      detalle,
      estado
    );


    boton.addEventListener(
      "click",
      () => abrirTarea(tarea.id)
    );


    listaTareas.appendChild(
      boton
    );

  });

}


document
  .getElementById(
    "buscar-tarea-compra"
  )
  .addEventListener(
    "input",
    mostrarTareas
  );


async function abrirTarea(tareaId) {

  try {

    tareaActual =
      await llamarApi(
        `/compras/tareas/${tareaId}`
      );


    document.getElementById(
      "titulo-tarea-compra"
    ).textContent =
      `Gestionar tarea N.º ${tareaActual.id}`;


    document.getElementById(
      "datos-tarea-compra"
    ).textContent =
      `${tareaActual.descripcion} · ${tareaActual.solicitante} · ${fechaLegible(tareaActual.fecha_solicitud)}`;


    document.getElementById(
      "estado-tarea-compra"
    ).value =
      tareaActual.estado;


    document.getElementById(
      "observaciones-tarea-compra"
    ).value =
      tareaActual.observaciones;


    mensaje(
      "mensaje-guardar-tarea",
      ""
    );


    mostrarHistorial(
      "historial-tarea-compra",
      tareaActual.historial
    );


    dialogoTarea.showModal();

  } catch (error) {

    mensaje(
      "mensaje-tareas-compra",
      error.message,
      true
    );

  }

}


formularioTarea.addEventListener(
  "submit",
  async (evento) => {

    evento.preventDefault();


    if (!tareaActual) {
      return;
    }


    const boton =
      document.getElementById(
        "boton-guardar-tarea-compra"
      );


    boton.disabled = true;


    try {

      const resultado =
        await llamarApi(
          `/compras/tareas/${tareaActual.id}`,
          {
            method: "PUT",

            body: JSON.stringify({

              estado:
                document.getElementById(
                  "estado-tarea-compra"
                ).value,

              observaciones:
                document
                  .getElementById(
                    "observaciones-tarea-compra"
                  )
                  .value
                  .trim() || null,

            }),

          }
        );


      dialogoTarea.close();


      await cargarTareas();


      mensaje(
        "mensaje-tareas-compra",

        resultado.pendiente
          ? resultado.mensaje
          : "Tarea actualizada; el cambio quedó en su historial."
      );


    } catch (error) {

      mensaje(
        "mensaje-guardar-tarea",
        error.message,
        true
      );


    } finally {

      boton.disabled = false;

    }

  }
);


/* ==========================================================
   RECARGA GENERAL
   ========================================================== */

window.addEventListener(
  "100t:recargar-datos",
  async () => {

    await Promise.all([
      cargarPlanillas(),
      cargarTareas(),
      cargarDiaCompras()
    ]);


    if (planillaActual) {

      await abrirPlanilla(
        planillaActual.id
      );

    }


    if (tareaActual) {

      await abrirTarea(
        tareaActual.id
      );

    }

  }
);


/* ==========================================================
   CERRAR DIÁLOGOS
   ========================================================== */

document
  .querySelectorAll("[data-cerrar]")
  .forEach(
    (boton) => {

      boton.addEventListener(
        "click",
        () => {

          const dialogo =
            document.getElementById(
              boton.dataset.cerrar
            );

          if (dialogo) {

            dialogo.close();

          }

        }
      );

    }
  );
// Selección por planilla; el detalle individual sigue disponible en cada fila.
let seleccionCompras=new Set();
let operacionLote=null;
function actualizarSeleccionCompras(){
  document.getElementById('contador-lote').textContent=`${seleccionCompras.size} seleccionadas`;
  document.getElementById('guardar-lote').disabled=!seleccionCompras.size;
}
function prepararLote(){
  seleccionCompras.clear();operacionLote=null;
  const estados=document.getElementById('estado-lote'), prov=document.getElementById('proveedor-lote');
  estados.replaceChildren(new Option('Elegí el nuevo estado',''));
  estadosSolicitud.forEach(e=>estados.add(new Option(e,e)));
  prov.replaceChildren(new Option('Elegí el proveedor',''),new Option('Sin proveedor asignado','ninguno'));
  proveedores.forEach(p=>prov.add(new Option(p.nombre,p.id)));
  actualizarSeleccionCompras();
}
document.getElementById('seleccionar-todas-compras').onclick=()=>{
  listaSolicitudes.querySelectorAll('input[type=checkbox]').forEach(c=>{c.checked=true;seleccionCompras.add(Number(c.value));});actualizarSeleccionCompras();
};
document.getElementById('quitar-seleccion-compras').onclick=()=>{
  listaSolicitudes.querySelectorAll('input[type=checkbox]').forEach(c=>c.checked=false);seleccionCompras.clear();actualizarSeleccionCompras();
};
document.getElementById('formulario-lote').onsubmit=async evento=>{
  evento.preventDefault();
  if(!planillaActual||!seleccionCompras.size)return;
  const estado=document.getElementById('estado-lote').value, proveedor=document.getElementById('proveedor-lote').value;
  if(!estado||!proveedor){mensaje('mensaje-solicitudes-compra','Elegí el estado y el proveedor para las solicitudes tildadas.',true);return;}
  const idPlanilla=planillaActual.id;
  const datos={estado,proveedor_id:proveedor==='ninguno'?null:Number(proveedor),solicitudes:planillaActual.solicitudes.filter(s=>seleccionCompras.has(s.id)).map(s=>({id:s.id,estado_anterior:s.estado,proveedor_anterior:s.proveedor_id??null}))};
  if(!confirm(`¿Aplicar ${estado} y el proveedor elegido a ${datos.solicitudes.length} solicitudes?`))return;
  const cuerpo=JSON.stringify(datos);
  if(!operacionLote||operacionLote.cuerpo!==cuerpo)operacionLote={cuerpo,id:crypto.randomUUID()};
  const bloqueados=[...document.querySelectorAll('main button,main input,main select')].map(el=>[el,el.disabled]);
  bloqueados.forEach(([el])=>el.disabled=true);
  mensaje('mensaje-solicitudes-compra','Guardando selección...');
  let guardado=false;
  try{
    const resultado=await llamarApi(`/compras/planillas/${idPlanilla}/lote`,{method:'PUT',headers:{'Idempotency-Key':operacionLote.id},body:cuerpo});
    guardado=true;seleccionCompras.clear();operacionLote=null;actualizarSeleccionCompras();
    // Obtener desde la red: evita mostrar el detalle anterior del caché offline.
    planillaActual=await llamarApi(`/compras/planillas/${idPlanilla}`);mostrarSolicitudes();mensaje('mensaje-solicitudes-compra',resultado.mensaje);
    // La lista de planillas también debe reflejar las solicitudes resueltas.
    await Promise.all([cargarPlanillas(),cargarDiaCompras()]);
  }catch(e){mensaje('mensaje-solicitudes-compra',guardado?'Los cambios se guardaron. '+e.message:e.message+' Si se interrumpió la conexión, podés reintentar el mismo guardado.',true);}
  finally{bloqueados.forEach(([el,antes])=>{if(el.isConnected)el.disabled=antes;});actualizarSeleccionCompras();}
};
