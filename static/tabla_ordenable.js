(() => {
  const preferencias = new WeakMap();
  const editores = new WeakMap();
  const dialogos = new WeakMap();
  const comparar = new Intl.Collator("es-AR", { numeric: true, sensitivity: "base" }).compare;
  function nodo(etiqueta, padre) {
    const elemento = document.createElement(etiqueta);
    padre.append(elemento);
    return elemento;
  }
  function accion(texto, ejecutar) {
    const boton = document.createElement("button");
    boton.type = "button";
    boton.textContent = texto;
    boton.addEventListener("click", () => ejecutar(boton));
    return boton;
  }
  function mostrar(destino, campos, datos, valores, inicial = "Obra", entrada = null, paginacion = null) {
    editores.get(destino)?.cerrar();
    destino.replaceChildren();
    const marco = nodo("div", destino);
    marco.destinoTabla = destino;
    marco.className = "tabla-100t-marco";
    marco.tabIndex = 0;
    const tabla = nodo("table", marco);
    tabla.className = "tabla-100t";
    const cabecera = nodo("tr", nodo("thead", tabla));
    const cuerpo = nodo("tbody", tabla);
    if (entrada) cuerpo.append(entrada);
    const orden = preferencias.get(destino) || { indice: Math.max(0, campos.indexOf(inicial)), sentido: 1 };
    preferencias.set(destino, orden);
    const crearFila = (dato) => {
      const fila = nodo("tr", cuerpo);
      const claves = valores(dato).map((valor) => {
        const celda = nodo("td", fila);
        if (valor instanceof Node) {
          celda.append(valor);
          return () => {
            if (valor instanceof HTMLSelectElement) return valor.selectedOptions[0]?.text || "";
            if (valor instanceof HTMLTextAreaElement) return valor.value;
            if (valor instanceof HTMLInputElement) return Number(valor.value.replace(",", "."));
            return valor.dataset?.orden || "";
          };
        }
        if (valor && typeof valor === "object") {
          celda.textContent = valor.texto;
          return valor.orden;
        }
        celda.textContent = valor ?? "";
        return valor ?? "";
      });
      return { fila, claves };
    };
    const compararClaves = (x, y) =>
      Number.isFinite(x) && Number.isFinite(y) ? x - y : comparar(String(x ?? ""), String(y ?? ""));
    const filas = paginacion ? [] : datos.map(crearFila);
    let pagina = 0;
    const paginas = paginacion ? Math.ceil(datos.length / paginacion.tamano) : 0;
    const controles = paginas > 1 ? nodo("div", destino) : null;
    let anterior, siguiente, estado;
    if (controles) {
      anterior = accion("Anterior", () => { pagina--; ordenar(); });
      siguiente = accion("Siguiente", () => { pagina++; ordenar(); });
      estado = document.createElement("span");
      estado.setAttribute("aria-live", "polite");
      controles.append(anterior, estado, siguiente);
    }
    const ordenar = () => {
      Array.from(cabecera.cells).forEach((celda, i) => {
        celda.setAttribute("aria-sort", i === orden.indice ? (orden.sentido === 1 ? "ascending" : "descending") : "none");
      });
      if (paginacion) {
        const {tamano, clave} = paginacion;
        cuerpo.replaceChildren();
        const ordenadas = [...datos].sort((a, b) =>
          orden.sentido * compararClaves(clave(a, orden.indice), clave(b, orden.indice)));
        for (const dato of ordenadas.slice(pagina * tamano, (pagina + 1) * tamano)) crearFila(dato);
        if (controles) {
          anterior.disabled = pagina === 0;
          siguiente.disabled = pagina + 1 === paginas;
          estado.textContent = " Página " + (pagina + 1) + " de " + paginas + " ";
        }
        return;
      }
      filas.sort((a, b) => {
        const lectura = (fila) => typeof fila.claves[orden.indice] === "function"
          ? fila.claves[orden.indice]() : fila.claves[orden.indice];
        const x = lectura(a), y = lectura(b);
        return orden.sentido * compararClaves(x, y);
      });
      for (const {fila} of filas) {
        cuerpo.append(fila);
        const editor = editores.get(destino);
        if (editor?.fila === fila) cuerpo.append(editor.renglon);
      }
    };
    campos.forEach((campo, indice) => {
      const th = nodo("th", cabecera);
      th.scope = "col";
      if (campo === "Acciones" || campo === "Selección") {
        th.textContent = campo;
      } else {
        th.append(accion(campo, () => {
          orden.sentido = orden.indice === indice ? -orden.sentido : 1;
          orden.indice = indice;
          pagina = 0;
          ordenar();
        }));
      }
    });
    ordenar();
  }
  function editar(dialogo, boton) {
    dialogos.get(dialogo)?.cerrar();
    const fila = boton?.closest("tr");
    const destino = boton?.closest(".tabla-100t-marco")?.destinoTabla;
    if (!fila?.isConnected || !destino) {
      if (!dialogo.open) dialogo.showModal();
      return;
    }
    editores.get(destino)?.cerrar();
    if (dialogo.open) dialogo.close();
    const sitio = document.createComment("editor de solicitud");
    dialogo.before(sitio);
    const renglon = document.createElement("tr");
    fila.after(renglon);
    const celda = nodo("td", renglon);
    celda.colSpan = fila.cells.length;
    celda.append(dialogo);
    dialogo.classList.add("editor-tabla-100t");
    const restaurar = () => {
      dialogo.removeEventListener("close", alCerrar);
      dialogo.classList.remove("editor-tabla-100t");
      sitio.replaceWith(dialogo);
      renglon.remove();
      editores.delete(destino);
      dialogos.delete(dialogo);
    };
    const alCerrar = () => { if (!dialogo.open) restaurar(); };
    const editor = { fila, renglon, cerrar: () => {
      if (dialogo.open) dialogo.close();
      restaurar();
    }};
    editores.set(destino, editor);
    dialogos.set(dialogo, editor);
    dialogo.addEventListener("close", alCerrar);
    dialogo.show();
  }
  window.tabla100t = { mostrar, accion, editar };
})();
