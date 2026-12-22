const express = require("express");
const XLSX = require("xlsx");

const db = require("../database");

const {
    verificarToken,
    verificarAdmin,
    requierePermiso
} = require("./authMiddleware");

const router = express.Router();


// =========================================================
// RESOLVER O CREAR UBICACIÓN POR NOMBRE / ID
// =========================================================

function resolverUbicacionId(ubicacion_id, ubicacion_nombre) {
    if (typeof ubicacion_nombre === "string" && ubicacion_nombre.trim() !== "") {
        const nombreLimpio = ubicacion_nombre.trim();
        const existente = db.prepare(`
            SELECT id FROM ubicaciones WHERE LOWER(nombre) = LOWER(?)
        `).get(nombreLimpio);
        if (existente) return existente.id;
        const insertado = db.prepare(`
            INSERT INTO ubicaciones (nombre, descripcion) VALUES (?, ?)
        `).run(nombreLimpio, "Creada desde registro de producto");
        return Number(insertado.lastInsertRowid);
    }
    if (ubicacion_id !== undefined && ubicacion_id !== null && String(ubicacion_id).trim() !== "" && !Number.isNaN(Number(ubicacion_id))) {
        return Number(ubicacion_id);
    }
    return null;
}

const SELECT_PRODUCTO_SQL = `
    SELECT
        p.id,
        p.nombre,
        p.marca,
        p.modelo,
        p.serial,
        p.descripcion,
        p.estado,
        p.codigo_interno,
        p.responsable_nombre,
        p.responsable_cargo,
        p.responsable_documento,
        p.fecha_asignacion,
        p.proveedor,
        p.fecha_garantia,
        p.placa_1,
        p.placa_2,
        p.perifericos,
        p.fecha_registro,

        c.id AS categoria_id,
        c.nombre AS categoria,

        u.id AS ubicacion_id,
        u.nombre AS ubicacion

    FROM productos p

    LEFT JOIN categorias c
        ON p.categoria_id = c.id

    LEFT JOIN ubicaciones u
        ON p.ubicacion_id = u.id
`;


// =========================================================
// GET /api/productos
// OBTENER TODOS LOS PRODUCTOS
// REQUIERE: PRODUCTOS_VER
// =========================================================

router.get(
    "/",
    verificarToken,
    requierePermiso("PRODUCTOS_VER"),
    (req, res) => {

    try {

        const productos = db.prepare(`
            ${SELECT_PRODUCTO_SQL}
            ORDER BY p.id DESC
        `).all();


        res.json({
            ok: true,
            productos
        });


    } catch (error) {

        console.error(
            "Error obteniendo productos:",
            error
        );

        res.status(500).json({
            ok: false,
            mensaje: "Error al obtener los productos."
        });

    }

});


// =========================================================
// CRUZA CÓDIGOS/PLACAS CON FACTURAS PENDIENTES AL GUARDAR MANUALMENTE
// =========================================================

function marcarItemFacturaComoRecibido(productoId, codigosCandidatos) {
    const limpios = [...new Set(
        (codigosCandidatos || [])
            .map(c => String(c || "").trim())
            .filter(Boolean)
    )];
    if (!productoId || limpios.length === 0) return 0;

    const stmtBuscar = db.prepare(`
        SELECT id
        FROM factura_items
        WHERE LOWER(TRIM(codigo_o_serial)) = LOWER(TRIM(?))
          AND recibido = 0
    `);
    const stmtMarcar = db.prepare(`
        UPDATE factura_items
        SET recibido = 1,
            fecha_recibido = CURRENT_TIMESTAMP,
            producto_id = ?
        WHERE id = ?
    `);

    let marcados = 0;
    for (const codigo of limpios) {
        const pendientes = stmtBuscar.all(codigo);
        for (const item of pendientes) {
            stmtMarcar.run(productoId, item.id);
            marcados++;
        }
    }
    return marcados;
}

// =========================================================
// FUNCIÓN COMPARTIDA DE IMPORTACIÓN Y CRUCE (INVENTARIO / ACTAS)
// =========================================================

function normalizarColumnaExcel(nombre) {
    return String(nombre || "")
        .trim()
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
}

function tomarCampo(filaObj, candidatos) {
    for (const key of candidatos) {
        if (filaObj[key] !== undefined && String(filaObj[key]).trim() !== "") {
            return String(filaObj[key]).trim();
        }
    }
    return "";
}

function ejecutarImportacionProductos(lista, usuarioId, modo = "inventario") {
    let creados = 0;
    let actualizados = 0;
    let omitidos = 0;
    const hoy = new Date().toISOString().slice(0, 10);

    const tx = db.transaction((items) => {
        for (const item of items) {
            const nombreRaw = String(item.nombre || "").trim();
            const codigoRaw = String(item.codigo_interno || item.codigo || "").trim();
            const serialRaw = item.serial && String(item.serial).trim() !== "" ? String(item.serial).trim() : null;
            const codigo_interno = codigoRaw || serialRaw || "";

            if (!codigo_interno) {
                omitidos++;
                continue;
            }

            // Cruce por código interno O por serial
            let existente = db
                .prepare("SELECT * FROM productos WHERE LOWER(codigo_interno) = LOWER(?) LIMIT 1")
                .get(codigo_interno);
            if (!existente && serialRaw) {
                existente = db
                    .prepare("SELECT * FROM productos WHERE LOWER(serial) = LOWER(?) OR LOWER(codigo_interno) = LOWER(?) LIMIT 1")
                    .get(serialRaw, serialRaw);
            }

            let categoriaId = item.categoria_id ? Number(item.categoria_id) : null;
            const nombreCategoria = String(item.categoria || "").trim();
            if (!categoriaId && nombreCategoria) {
                const catExistente = db
                    .prepare("SELECT id FROM categorias WHERE LOWER(nombre) = LOWER(?)")
                    .get(nombreCategoria);
                if (catExistente) {
                    categoriaId = catExistente.id;
                } else {
                    const nuevaCat = db
                        .prepare("INSERT INTO categorias (nombre, descripcion) VALUES (?, ?)")
                        .run(nombreCategoria, "Importada masivamente");
                    categoriaId = Number(nuevaCat.lastInsertRowid);
                }
            }

            const ubicacionId = resolverUbicacionId(item.ubicacion_id, item.ubicacion);
            const respNombre = item.responsable_nombre ? String(item.responsable_nombre).trim() : null;
            const respCargo = item.responsable_cargo ? String(item.responsable_cargo).trim() : null;
            const respDoc = item.responsable_documento ? String(item.responsable_documento).trim() : null;
            const placa1Val = item.placa_1 ? String(item.placa_1).trim() : null;
            const placa2Val = item.placa_2 ? String(item.placa_2).trim() : null;
            const perifericosVal = item.perifericos ? String(item.perifericos).trim() : null;

            let estadoVal = String(item.estado || "").trim();
            if (!estadoVal) {
                estadoVal = (modo === "actas" || respNombre) ? "Asignado" : "Disponible";
            }

            if (existente) {
                const nombreFinal = nombreRaw || existente.nombre;
                db.prepare(`
                    UPDATE productos SET
                        nombre = ?,
                        marca = COALESCE(?, marca),
                        modelo = COALESCE(?, modelo),
                        serial = COALESCE(?, serial),
                        descripcion = COALESCE(?, descripcion),
                        categoria_id = COALESCE(?, categoria_id),
                        ubicacion_id = COALESCE(?, ubicacion_id),
                        estado = ?,
                        responsable_nombre = COALESCE(?, responsable_nombre),
                        responsable_cargo = COALESCE(?, responsable_cargo),
                        responsable_documento = COALESCE(?, responsable_documento),
                        fecha_asignacion = COALESCE(?, fecha_asignacion),
                        proveedor = COALESCE(?, proveedor),
                        fecha_garantia = COALESCE(?, fecha_garantia),
                        placa_1 = COALESCE(?, placa_1),
                        placa_2 = COALESCE(?, placa_2),
                        perifericos = COALESCE(?, perifericos)
                    WHERE id = ?
                `).run(
                    nombreFinal,
                    item.marca ? String(item.marca).trim() : null,
                    item.modelo ? String(item.modelo).trim() : null,
                    serialRaw,
                    item.descripcion ? String(item.descripcion).trim() : null,
                    categoriaId,
                    ubicacionId,
                    estadoVal,
                    respNombre,
                    respCargo,
                    respDoc,
                    respNombre ? hoy : null,
                    item.proveedor ? String(item.proveedor).trim() : null,
                    item.fecha_garantia ? String(item.fecha_garantia).trim() : null,
                    placa1Val,
                    placa2Val,
                    perifericosVal,
                    existente.id
                );
                db.prepare(`
                    INSERT INTO historial (producto_id, usuario_id, accion, descripcion)
                    VALUES (?, ?, ?, ?)
                `).run(
                    existente.id,
                    usuarioId,
                    modo === "actas" ? "ACTA_ASIGNADA" : "IMPORTACION",
                    modo === "actas"
                        ? `Acta asignada por Excel a ${respNombre || "usuario"}: ${nombreFinal}`
                        : `Producto cruzado/actualizado por importación masiva: ${nombreFinal}`
                );
                marcarItemFacturaComoRecibido(existente.id, [codigo_interno, serialRaw, placa1Val, placa2Val]);
                actualizados++;
            } else {
                const nombreFinal = nombreRaw || `Equipo ${codigo_interno}`;
                const ins = db.prepare(`
                    INSERT INTO productos (
                        nombre, marca, modelo, serial, descripcion,
                        categoria_id, ubicacion_id, estado, codigo_interno,
                        responsable_nombre, responsable_cargo, responsable_documento,
                        fecha_asignacion, proveedor, fecha_garantia
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                `).run(
                    nombreFinal,
                    item.marca ? String(item.marca).trim() : null,
                    item.modelo ? String(item.modelo).trim() : null,
                    serialRaw,
                    item.descripcion ? String(item.descripcion).trim() : null,
                    categoriaId,
                    ubicacionId,
                    estadoVal,
                    codigo_interno,
                    respNombre,
                    respCargo,
                    respDoc,
                    respNombre ? hoy : null,
                    item.proveedor ? String(item.proveedor).trim() : null,
                    item.fecha_garantia ? String(item.fecha_garantia).trim() : null
                );
                db.prepare(`
                    INSERT INTO historial (producto_id, usuario_id, accion, descripcion)
                    VALUES (?, ?, ?, ?)
                `).run(
                    ins.lastInsertRowid,
                    usuarioId,
                    modo === "actas" ? "ACTA_ASIGNADA" : "IMPORTACION",
                    modo === "actas"
                        ? `Equipo registrado y asignado por acta Excel (${respNombre || "sin usuario"}): ${nombreFinal}`
                        : `Producto creado por importación masiva: ${nombreFinal}`
                );
                marcarItemFacturaComoRecibido(ins.lastInsertRowid, [codigo_interno, serialRaw, placa1Val, placa2Val]);
                creados++;
            }
        }
    });

    tx(lista);
    return { creados, actualizados, omitidos };
}

// =========================================================
// POST /api/productos/importar
// IMPORTACIÓN MASIVA DESDE CSV / ARREGLO
// REQUIERE: PRODUCTOS_CREAR
// =========================================================

router.post(
    "/importar",
    verificarToken,
    requierePermiso("PRODUCTOS_CREAR"),
    (req, res) => {
        try {
            const lista = Array.isArray(req.body?.productos) ? req.body.productos : [];
            const modo = req.body?.modo === "actas" ? "actas" : "inventario";
            if (lista.length === 0) {
                return res.status(400).json({
                    ok: false,
                    mensaje: "No se recibieron productos para importar."
                });
            }

            const { creados, actualizados, omitidos } = ejecutarImportacionProductos(
                lista,
                req.usuario.id,
                modo
            );

            return res.json({
                ok: true,
                mensaje: `${modo === "actas" ? "Cruce de actas" : "Cruce e importación"} completado: ${creados} creados, ${actualizados} actualizados/cruzados, ${omitidos} omitidos.`,
                creados,
                actualizados,
                omitidos
            });
        } catch (error) {
            console.error("Error en importación masiva:", error);
            return res.status(500).json({
                ok: false,
                mensaje: "Error procesando la importación masiva."
            });
        }
    }
);

// =========================================================
// POST /api/productos/importar-excel
// IMPORTACIÓN Y CRUCE DESDE EXCEL (.xlsx / .xls) PARA INVENTARIO O ACTAS
// REQUIERE: PRODUCTOS_CREAR
// =========================================================

router.post(
    "/importar-excel",
    verificarToken,
    requierePermiso("PRODUCTOS_CREAR"),
    (req, res) => {
        try {
            const excelBase64 = String(req.body?.excelBase64 || "").trim();
            const modo = req.body?.modo === "actas" ? "actas" : "inventario";
            if (!excelBase64) {
                return res.status(400).json({
                    ok: false,
                    mensaje: "No se recibió el archivo Excel."
                });
            }

            const base64Limpio = excelBase64.replace(/^data:[^;]+;base64,/i, "");
            const buffer = Buffer.from(base64Limpio, "base64");
            const workbook = XLSX.read(buffer, { type: "buffer" });

            if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
                return res.status(400).json({ ok: false, mensaje: "El archivo Excel no contiene hojas." });
            }

            // Buscar la hoja más completa/reciente con equipos + responsable + CECO
            let filasValidas = [];
            let headerIdx = 0;
            let mejorPuntaje = -1;

            for (const nombreHoja of workbook.SheetNames) {
                const rawRows = XLSX.utils.sheet_to_json(workbook.Sheets[nombreHoja], {
                    header: 1,
                    defval: "",
                    raw: false
                });
                const limpias = rawRows
                    .map(f => (Array.isArray(f) ? f.map(c => String(c ?? "").trim()) : []))
                    .filter(f => f.some(c => c !== ""));
                if (limpias.length < 2) continue;

                for (let r = 0; r < Math.min(10, limpias.length); r++) {
                    const colsNorm = limpias[r].map(normalizarColumnaExcel);
                    let puntaje = 0;
                    if (colsNorm.some(c => c.includes("serial") || c.includes("placa") || c === "interno" || c.includes("codigo"))) puntaje += 2;
                    if (colsNorm.some(c => c.includes("responsable"))) puntaje += 2;
                    if (colsNorm.some(c => c.includes("documento"))) puntaje += 2;
                    if (colsNorm.some(c => c.includes("ceco"))) puntaje += 1;
                    if (colsNorm.some(c => c.includes("sede"))) puntaje += 1;

                    // >= para preferir las hojas más recientes (últimas) en libros mensuales
                    if (puntaje >= mejorPuntaje) {
                        mejorPuntaje = puntaje;
                        filasValidas = limpias;
                        headerIdx = r;
                    }
                }
            }

            if (filasValidas.length < 2) {
                return res.status(400).json({
                    ok: false,
                    mensaje: "El Excel no tiene suficientes filas (se requiere encabezado + datos)."
                });
            }

            const headers = filasValidas[headerIdx].map(normalizarColumnaExcel);
            const productosImportar = [];
            const noPersonas = new Set([
                "almacenado", "almacen med", "almaced med", "perdido", "devuelto",
                "validando", "en rack", "rack", "servidor", "bodega", "buscar",
                "accor", "prestado th", "prestado a th", "en uso th", "nan", "0",
                "equipo bot medellin", "backup med", "bot med", "en proceso de baja"
            ]);

            for (let r = headerIdx + 1; r < filasValidas.length; r++) {
                const valores = filasValidas[r];
                const filaObj = {};
                headers.forEach((col, idx) => {
                    if (col) filaObj[col] = valores[idx] ?? "";
                });

                const placaCol = tomarCampo(filaObj, ["placa", "interno", "codigo_activo", "activo", "etiqueta", "id_activo"]);
                const codigoRef = tomarCampo(filaObj, ["codigo_interno", "codigo"]);
                const serialCol = tomarCampo(filaObj, ["serial", "numero_de_serie", "no_serie", "serie", "sn", "s_n", "service_tag"]);

                // Si 'codigo' es SKU/modelo (ej. CATNBCI5G11HP240 / MONLED22SAM) y existe placa/serial (AS28480),
                // la placa/serial es el identificador único real del equipo.
                const esCodigoSKU = /^(CAT|MON)/i.test(codigoRef);
                const codigoUnico = placaCol || (!esCodigoSKU ? codigoRef : "") || serialCol;
                if (!codigoUnico || codigoUnico.toLowerCase() === "nan" || /^total/i.test(codigoUnico)) continue;

                const descTipo = tomarCampo(filaObj, ["nombre", "equipo", "nombre_del_equipo", "producto", "descripcion", "descripcion_equipo", "tipo_equipo"]);
                const modeloCol = tomarCampo(filaObj, ["modelo", "referencia"]) || (esCodigoSKU ? codigoRef : "");

                let categoriaInf = tomarCampo(filaObj, ["categoria", "tipo"]);
                if (!categoriaInf) {
                    const baseTxt = `${descTipo} ${modeloCol}`.toLowerCase();
                    if (baseTxt.includes("mon")) categoriaInf = "Monitores";
                    else if (baseTxt.includes("serv")) categoriaInf = "Servidores";
                    else if (baseTxt.includes("port") || baseTxt.includes("catnb") || baseTxt.includes("cpu")) categoriaInf = "Computadores";
                }

                const nombreFinal = descTipo || (categoriaInf === "Monitores" ? "Monitor" : categoriaInf === "Servidores" ? "Servidor" : "Portátil");

                const respRaw = tomarCampo(filaObj, [
                    "responsable_nombre", "responsable", "usuario", "usuario_asignado", "asignado_a",
                    "nombre_receptor", "receptor", "colaborador", "empleado"
                ]);
                const respLower = respRaw.toLowerCase();
                const esNoPersona = !respRaw || noPersonas.has(respLower) || respLower.startsWith("robado");

                const docRaw = tomarCampo(filaObj, [
                    "responsable_documento", "documento", "cedula", "cc", "dni", "id_usuario", "identificacion"
                ]);
                const docFinal = (esNoPersona || noPersonas.has(docRaw.toLowerCase())) ? "" : docRaw;

                const ceco = tomarCampo(filaObj, ["ceco", "centro_de_costos", "area", "departamento"]);
                const cargoCol = tomarCampo(filaObj, ["responsable_cargo", "cargo", "puesto"]) || ceco;
                const estadoCol = tomarCampo(filaObj, ["estado", "estatus", "estado_persona", "estado_factura"]);

                let estadoFinal = estadoCol;
                if (respLower === "perdido" || respLower.startsWith("robado") || respLower === "devuelto") {
                    estadoFinal = "Dado de baja";
                } else if (respLower === "almacenado" || respLower === "en rack" || respLower === "bodega" || respLower === "almacen med") {
                    estadoFinal = "Disponible";
                } else if (!esNoPersona) {
                    estadoFinal = "En uso";
                } else if (!estadoFinal || estadoFinal === "V" || estadoFinal === "OK" || estadoFinal === "Activo") {
                    estadoFinal = "Disponible";
                }

                const obs = tomarCampo(filaObj, ["observaciones", "observacion", "notas", "columna1"]);
                const descCompleta = [ceco ? `CECO: ${ceco}` : "", obs].filter(Boolean).join(" | ");

                productosImportar.push({
                    codigo_interno: codigoUnico,
                    placa_1: placaCol || codigoUnico,
                    nombre: nombreFinal,
                    marca: tomarCampo(filaObj, ["marca", "fabricante"]),
                    modelo: modeloCol,
                    serial: (serialCol && serialCol.toLowerCase() !== "nan") ? serialCol : codigoUnico,
                    categoria: categoriaInf || "Computadores",
                    ubicacion: tomarCampo(filaObj, ["ubicacion", "sede", "oficina", "area_ubicacion"]),
                    estado: estadoFinal,
                    responsable_nombre: esNoPersona ? "" : respRaw,
                    responsable_documento: docFinal,
                    responsable_cargo: cargoCol,
                    proveedor: tomarCampo(filaObj, ["proveedor"]),
                    fecha_garantia: tomarCampo(filaObj, ["fecha_garantia", "garantia"]),
                    descripcion: descCompleta
                });
            }

            if (productosImportar.length === 0) {
                return res.status(400).json({
                    ok: false,
                    mensaje: "No se encontraron filas válidas con código o serial en el Excel."
                });
            }

            const { creados, actualizados, omitidos } = ejecutarImportacionProductos(
                productosImportar,
                req.usuario.id,
                modo
            );

            return res.json({
                ok: true,
                mensaje: `${modo === "actas" ? "Actas asignadas procesadas" : "Inventario antiguo cruzado"}: ${creados} creados, ${actualizados} actualizados/cruzados, ${omitidos} omitidos.`,
                creados,
                actualizados,
                omitidos,
                productos_procesados: productosImportar
            });
        } catch (error) {
            console.error("Error importando Excel:", error);
            return res.status(500).json({
                ok: false,
                mensaje: "No se pudo procesar el archivo Excel (.xlsx / .xls)."
            });
        }
    }
);


// =========================================================
// GET /api/productos/:id
// OBTENER UN PRODUCTO
// REQUIERE: PRODUCTOS_VER
// =========================================================

router.get(
    "/:id",
    verificarToken,
    requierePermiso("PRODUCTOS_VER"),
    (req, res) => {

    try {

        const producto = db.prepare(`
            ${SELECT_PRODUCTO_SQL}
            WHERE p.id = ?
        `).get(req.params.id);


        if (!producto) {

            return res.status(404).json({
                ok: false,
                mensaje: "Producto no encontrado."
            });

        }


        res.json({
            ok: true,
            producto
        });


    } catch (error) {

        console.error(
            "Error obteniendo producto:",
            error
        );

        res.status(500).json({
            ok: false,
            mensaje: "Error al obtener el producto."
        });

    }

});


// =========================================================
// POST /api/productos
// CREAR PRODUCTO
// REQUIERE: PRODUCTOS_CREAR
// =========================================================

router.post(
    "/",
    verificarToken,
    requierePermiso("PRODUCTOS_CREAR"),
    (req, res) => {

    try {

        const {
            nombre,
            marca,
            modelo,
            serial,
            descripcion,
            categoria_id,
            ubicacion_id,
            ubicacion,
            estado,
            codigo_interno,
            responsable_nombre,
            responsable_cargo,
            responsable_documento,
            fecha_asignacion,
            proveedor,
            fecha_garantia,
            placa_1,
            placa_2,
            perifericos
        } = req.body;


        // -----------------------------------------------
        // VALIDACIONES
        // -----------------------------------------------

        if (
            !nombre ||
            !codigo_interno
        ) {

            return res.status(400).json({
                ok: false,
                mensaje:
                    "El nombre y el código interno son obligatorios."
            });

        }


        // -----------------------------------------------
        // COMPROBAR CÓDIGO INTERNO
        // -----------------------------------------------

        const codigoExiste = db.prepare(`
            SELECT id
            FROM productos
            WHERE codigo_interno = ?
        `).get(codigo_interno);


        if (codigoExiste) {

            return res.status(409).json({
                ok: false,
                mensaje:
                    "El código interno ya existe."
            });

        }


        // -----------------------------------------------
        // COMPROBAR SERIAL
        // -----------------------------------------------

        if (serial && serial.trim() !== "") {

            const serialExiste = db.prepare(`
                SELECT id
                FROM productos
                WHERE serial = ?
            `).get(serial);


            if (serialExiste) {

                return res.status(409).json({
                    ok: false,
                    mensaje:
                        "El serial ya está registrado."
                });

            }

        }


        // -----------------------------------------------
        // INSERTAR
        // -----------------------------------------------

        const ubicacionResuelta = resolverUbicacionId(ubicacion_id, ubicacion);
        const fechaAsig = fecha_asignacion || (responsable_nombre ? new Date().toISOString().slice(0, 10) : null);

        const resultado = db.prepare(`
            INSERT INTO productos (
                nombre,
                marca,
                modelo,
                serial,
                descripcion,
                categoria_id,
                ubicacion_id,
                estado,
                codigo_interno,
                responsable_nombre,
                responsable_cargo,
                responsable_documento,
                fecha_asignacion,
                proveedor,
                fecha_garantia,
                placa_1,
                placa_2,
                perifericos
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
            nombre,
            marca || null,
            modelo || null,
            serial && serial.trim() !== "" ? serial.trim() : null,
            descripcion || null,
            categoria_id || null,
            ubicacionResuelta,
            estado || "DISPONIBLE",
            codigo_interno,
            responsable_nombre || null,
            responsable_cargo || null,
            responsable_documento || null,
            fechaAsig,
            proveedor || null,
            fecha_garantia || null,
            placa_1 || null,
            placa_2 || null,
            perifericos || null
        );


        const productoId =
            resultado.lastInsertRowid;

        marcarItemFacturaComoRecibido(productoId, [codigo_interno, serial, placa_1, placa_2]);


        // -----------------------------------------------
        // HISTORIAL
        // -----------------------------------------------

        const detalleAsignacion = responsable_nombre ? ` (Asignado a: ${responsable_nombre})` : "";
        db.prepare(`
            INSERT INTO historial (
                producto_id,
                usuario_id,
                accion,
                descripcion
            )
            VALUES (?, ?, ?, ?)
        `).run(
            productoId,
            req.usuario.id,
            "CREACION",
            `Producto creado: ${nombre}${detalleAsignacion}`
        );


        // -----------------------------------------------
        // OBTENER PRODUCTO CREADO
        // -----------------------------------------------

        const producto = db.prepare(`
            ${SELECT_PRODUCTO_SQL}
            WHERE p.id = ?
        `).get(productoId);


        res.status(201).json({
            ok: true,
            mensaje: "Producto creado correctamente.",
            producto
        });


    } catch (error) {

        console.error(
            "Error creando producto:",
            error
        );

        res.status(500).json({
            ok: false,
            mensaje: "Error al crear el producto."
        });

    }

});


// =========================================================
// PUT /api/productos/:id
// ACTUALIZAR PRODUCTO
// REQUIERE: PRODUCTOS_EDITAR
// =========================================================

router.put(
    "/:id",
    verificarToken,
    requierePermiso("PRODUCTOS_EDITAR"),
    (req, res) => {

    try {

        const id = req.params.id;

        const {
            nombre,
            marca,
            modelo,
            serial,
            descripcion,
            categoria_id,
            ubicacion_id,
            ubicacion,
            estado,
            codigo_interno,
            responsable_nombre,
            responsable_cargo,
            responsable_documento,
            fecha_asignacion,
            proveedor,
            fecha_garantia,
            placa_1,
            placa_2,
            perifericos
        } = req.body;


        const productoExiste = db.prepare(`
            SELECT *
            FROM productos
            WHERE id = ?
        `).get(id);


        if (!productoExiste) {

            return res.status(404).json({
                ok: false,
                mensaje: "Producto no encontrado."
            });

        }


        // -----------------------------------------------
        // VALIDAR CÓDIGO
        // -----------------------------------------------

        if (codigo_interno) {

            const codigoExiste = db.prepare(`
                SELECT id
                FROM productos
                WHERE codigo_interno = ?
                AND id != ?
            `).get(
                codigo_interno,
                id
            );


            if (codigoExiste) {

                return res.status(409).json({
                    ok: false,
                    mensaje:
                        "El código interno ya pertenece a otro producto."
                });

            }

        }


        // -----------------------------------------------
        // VALIDAR SERIAL
        // -----------------------------------------------

        if (serial && serial.trim() !== "") {

            const serialExiste = db.prepare(`
                SELECT id
                FROM productos
                WHERE serial = ?
                AND id != ?
            `).get(
                serial,
                id
            );


            if (serialExiste) {

                return res.status(409).json({
                    ok: false,
                    mensaje:
                        "El serial ya pertenece a otro producto."
                });

            }

        }


        // -----------------------------------------------
        // ACTUALIZAR
        // -----------------------------------------------

        const ubicacionResuelta = resolverUbicacionId(ubicacion_id, ubicacion);
        const fechaAsig = fecha_asignacion || (responsable_nombre ? (productoExiste.fecha_asignacion || new Date().toISOString().slice(0, 10)) : null);

        db.prepare(`
            UPDATE productos
            SET
                nombre = ?,
                marca = ?,
                modelo = ?,
                serial = ?,
                descripcion = ?,
                categoria_id = ?,
                ubicacion_id = ?,
                estado = ?,
                codigo_interno = ?,
                responsable_nombre = ?,
                responsable_cargo = ?,
                responsable_documento = ?,
                fecha_asignacion = ?,
                proveedor = ?,
                fecha_garantia = ?,
                placa_1 = ?,
                placa_2 = ?,
                perifericos = ?
            WHERE id = ?
        `).run(
            nombre,
            marca || null,
            modelo || null,
            serial && serial.trim() !== "" ? serial.trim() : null,
            descripcion || null,
            categoria_id || null,
            ubicacionResuelta,
            estado || "DISPONIBLE",
            codigo_interno,
            responsable_nombre || null,
            responsable_cargo || null,
            responsable_documento || null,
            fechaAsig,
            proveedor || null,
            fecha_garantia || null,
            placa_1 || null,
            placa_2 || null,
            perifericos || null,
            id
        );


        // -----------------------------------------------
        // HISTORIAL
        // -----------------------------------------------

        const detalleResp = responsable_nombre ? ` (Responsable: ${responsable_nombre})` : "";
        db.prepare(`
            INSERT INTO historial (
                producto_id,
                usuario_id,
                accion,
                descripcion
            )
            VALUES (?, ?, ?, ?)
        `).run(
            id,
            req.usuario.id,
            "ACTUALIZACION",
            `Producto actualizado: ${nombre}${detalleResp}`
        );

        marcarItemFacturaComoRecibido(id, [codigo_interno, serial, placa_1, placa_2]);


        // -----------------------------------------------
        // DEVOLVER PRODUCTO
        // -----------------------------------------------

        const producto = db.prepare(`
            ${SELECT_PRODUCTO_SQL}
            WHERE p.id = ?
        `).get(id);


        res.json({
            ok: true,
            mensaje:
                "Producto actualizado correctamente.",
            producto
        });


    } catch (error) {

        console.error(
            "Error actualizando producto:",
            error
        );

        res.status(500).json({
            ok: false,
            mensaje:
                "Error al actualizar el producto."
        });

    }

});


// =========================================================
// DELETE /api/productos/:id
// DAR DE BAJA
// REQUIERE: PRODUCTOS_BAJA
// =========================================================

router.delete(
    "/:id",
    verificarToken,
    requierePermiso("PRODUCTOS_BAJA"),
    (req, res) => {

    try {

        const id = req.params.id;


        // -----------------------------------------------
        // BUSCAR PRODUCTO
        // -----------------------------------------------

        const producto = db.prepare(`
            SELECT *
            FROM productos
            WHERE id = ?
        `).get(id);


        if (!producto) {

            return res.status(404).json({
                ok: false,
                mensaje: "Producto no encontrado."
            });

        }


        // -----------------------------------------------
        // EVITAR DAR DE BAJA DOS VECES
        // -----------------------------------------------

        const estadoActualNorm = String(producto.estado || "").trim().toUpperCase().replace(/_/g, " ");
        if (estadoActualNorm === "DADO DE BAJA") {

            return res.status(400).json({
                ok: false,
                mensaje:
                    "El producto ya se encuentra dado de baja."
            });

        }


        // -----------------------------------------------
        // BAJA LÓGICA
        // -----------------------------------------------

        db.prepare(`
            UPDATE productos
            SET estado = ?
            WHERE id = ?
        `).run(
            "Dado de baja",
            id
        );


        // -----------------------------------------------
        // HISTORIAL
        // -----------------------------------------------

        db.prepare(`
            INSERT INTO historial (
                producto_id,
                usuario_id,
                accion,
                descripcion
            )
            VALUES (?, ?, ?, ?)
        `).run(
            id,
            req.usuario.id,
            "BAJA",
            `Producto dado de baja: ${producto.nombre}`
        );


        // -----------------------------------------------
        // RESPUESTA
        // -----------------------------------------------

        return res.json({
            ok: true,
            mensaje:
                "Producto dado de baja correctamente."
        });


    } catch (error) {

        console.error(
            "ERROR REAL AL DAR DE BAJA:",
            error
        );

        return res.status(500).json({
            ok: false,
            mensaje:
                "Error interno al dar de baja el producto."
        });

    }

});


// =========================================================
// DELETE /api/productos/:id/eliminar
// ELIMINAR REGISTRO DEFINITIVAMENTE (SOLO ADMIN)
// =========================================================

router.delete(
    "/:id/eliminar",
    verificarToken,
    verificarAdmin,
    (req, res) => {
        try {
            const id = Number(req.params.id);
            if (!Number.isInteger(id) || id <= 0) {
                return res.status(400).json({
                    ok: false,
                    mensaje: "ID de producto inválido."
                });
            }

            const producto = db.prepare(`
                SELECT id, nombre
                FROM productos
                WHERE id = ?
            `).get(id);

            if (!producto) {
                return res.status(404).json({
                    ok: false,
                    mensaje: "Producto no encontrado."
                });
            }

            const eliminarDefinitivo = db.transaction(() => {
                db.prepare(`
                    UPDATE factura_items
                    SET producto_id = NULL, recibido = 0, fecha_recibido = NULL
                    WHERE producto_id = ?
                `).run(id);

                db.prepare(`
                    UPDATE actas_usuario
                    SET producto_id = NULL
                    WHERE producto_id = ?
                `).run(id);

                db.prepare(`
                    DELETE FROM historial
                    WHERE producto_id = ?
                `).run(id);

                db.prepare(`
                    DELETE FROM productos
                    WHERE id = ?
                `).run(id);
            });

            eliminarDefinitivo();

            return res.json({
                ok: true,
                mensaje: `Registro "${producto.nombre}" eliminado definitivamente.`
            });
        } catch (error) {
            console.error("ERROR AL ELIMINAR PRODUCTO DEFINITIVAMENTE:", error);
            return res.status(500).json({
                ok: false,
                mensaje: "Error interno al eliminar el registro."
            });
        }
    }
);


module.exports = router;