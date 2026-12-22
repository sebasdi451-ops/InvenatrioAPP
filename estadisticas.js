const express = require("express");
const db = require("../database");
const { verificarToken } = require("./authMiddleware");

const router = express.Router();

function normalizarEstadoProducto(estadoRaw) {
    const e = String(estadoRaw || "").trim().toUpperCase();
    if (!e || e.includes("DISPONIB") || e === "ACTIVO" || e === "LIBRE" || e === "STOCK") {
        return "DISPONIBLE";
    }
    if (e.includes("ASIGNAD") || e.includes("EN USO") || e.includes("PRESTAD") || e.includes("OCUPAD") || e.includes("ENTREGAD")) {
        return "ASIGNADO";
    }
    if (e.includes("MANTEN") || e.includes("REPAR") || e.includes("DAÑ") || e.includes("DANAD") || e.includes("REVISION")) {
        return "MANTENIMIENTO";
    }
    if (e.includes("BAJA") || e.includes("RETIR") || e.includes("INACTIV") || e.includes("OBSOLET") || e.includes("PERDID") || e.includes("ROBAD")) {
        return "BAJA";
    }
    return "OTRO";
}

function parsearFechaGarantia(valor) {
    const texto = String(valor || "").trim();
    if (!texto) return null;
    const matchISO = texto.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (matchISO) {
        const d = new Date(Number(matchISO[1]), Number(matchISO[2]) - 1, Number(matchISO[3]));
        return isNaN(d.getTime()) ? null : d;
    }
    const matchDMY = texto.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})/);
    if (matchDMY) {
        const d = new Date(Number(matchDMY[3]), Number(matchDMY[2]) - 1, Number(matchDMY[1]));
        return isNaN(d.getTime()) ? null : d;
    }
    const d = new Date(texto);
    return isNaN(d.getTime()) ? null : d;
}

// =========================================================
// GET /api/estadisticas
// =========================================================

router.get("/", verificarToken, (req, res) => {
    try {
        const periodoParam = String(req.query.periodo || "30").trim().toLowerCase();
        const categoriaId = req.query.categoria_id ? Number(req.query.categoria_id) : null;
        const ubicacionId = req.query.ubicacion_id ? Number(req.query.ubicacion_id) : null;

        // 1. Catálogos para filtros
        const categoriasLista = db.prepare("SELECT id, nombre FROM categorias ORDER BY nombre ASC").all();
        const ubicacionesLista = db.prepare("SELECT id, nombre FROM ubicaciones ORDER BY nombre ASC").all();

        // 2. Productos (con filtros opcionales)
        const filtrosSQL = [];
        const paramsSQL = [];
        if (categoriaId) {
            filtrosSQL.push("p.categoria_id = ?");
            paramsSQL.push(categoriaId);
        }
        if (ubicacionId) {
            filtrosSQL.push("p.ubicacion_id = ?");
            paramsSQL.push(ubicacionId);
        }
        const whereSQL = filtrosSQL.length > 0 ? `WHERE ${filtrosSQL.join(" AND ")}` : "";

        const productos = db.prepare(`
            SELECT
                p.id,
                p.codigo_interno,
                p.nombre,
                p.marca,
                p.modelo,
                p.estado,
                p.categoria_id,
                p.ubicacion_id,
                p.responsable_nombre,
                p.responsable_documento,
                p.proveedor,
                p.fecha_garantia,
                p.fecha_registro,
                COALESCE(c.nombre, 'Sin categoría') AS categoria_nombre,
                COALESCE(u.nombre, 'Sin ubicación') AS ubicacion_nombre
            FROM productos p
            LEFT JOIN categorias c ON p.categoria_id = c.id
            LEFT JOIN ubicaciones u ON p.ubicacion_id = u.id
            ${whereSQL}
        `).all(...paramsSQL);

        // Estados, categorías, ubicaciones, marcas, garantías
        const estadosConteo = {
            DISPONIBLE: 0,
            ASIGNADO: 0,
            MANTENIMIENTO: 0,
            BAJA: 0,
            OTRO: 0
        };

        const mapaCategorias = new Map();
        const mapaUbicaciones = new Map();
        const mapaMarcas = new Map();

        const hoy = new Date();
        hoy.setHours(0, 0, 0, 0);
        const en60Dias = new Date(hoy.getTime() + 60 * 24 * 60 * 60 * 1000);

        const garantias = {
            vigentes: 0,
            por_vencer: 0,
            vencidas: 0,
            sin_fecha: 0,
            proximas_lista: []
        };

        for (const p of productos) {
            const est = normalizarEstadoProducto(p.estado);
            estadosConteo[est] = (estadosConteo[est] || 0) + 1;

            // Categoría
            const catNom = p.categoria_nombre || "Sin categoría";
            if (!mapaCategorias.has(catNom)) {
                mapaCategorias.set(catNom, { nombre: catNom, total: 0, disponibles: 0, asignados: 0, mantenimiento: 0, bajas: 0 });
            }
            const catObj = mapaCategorias.get(catNom);
            catObj.total++;
            if (est === "DISPONIBLE") catObj.disponibles++;
            else if (est === "ASIGNADO") catObj.asignados++;
            else if (est === "MANTENIMIENTO") catObj.mantenimiento++;
            else if (est === "BAJA") catObj.bajas++;

            // Ubicación
            const ubiNom = p.ubicacion_nombre || "Sin ubicación";
            mapaUbicaciones.set(ubiNom, (mapaUbicaciones.get(ubiNom) || 0) + 1);

            // Marca
            const marcaNom = String(p.marca || "").trim() || "Sin marca";
            mapaMarcas.set(marcaNom, (mapaMarcas.get(marcaNom) || 0) + 1);

            // Garantías (excluir dados de baja de alertas críticas)
            if (est !== "BAJA") {
                const fechaG = parsearFechaGarantia(p.fecha_garantia);
                if (!fechaG) {
                    garantias.sin_fecha++;
                } else if (fechaG < hoy) {
                    garantias.vencidas++;
                } else if (fechaG <= en60Dias) {
                    garantias.por_vencer++;
                    const diasRestantes = Math.ceil((fechaG.getTime() - hoy.getTime()) / (24 * 60 * 60 * 1000));
                    garantias.proximas_lista.push({
                        id: p.id,
                        codigo: p.codigo_interno,
                        nombre: p.nombre,
                        marca: p.marca || "",
                        fecha_garantia: p.fecha_garantia,
                        dias_restantes: diasRestantes
                    });
                } else {
                    garantias.vigentes++;
                }
            }
        }

        garantias.proximas_lista.sort((a, b) => a.dias_restantes - b.dias_restantes);
        garantias.proximas_lista = garantias.proximas_lista.slice(0, 8);

        const totalEquipos = productos.length;
        const operativos = totalEquipos - estadosConteo.BAJA;
        const tasaAsignacion = operativos > 0
            ? Math.round((estadosConteo.ASIGNADO / operativos) * 100)
            : 0;

        const porCategoria = Array.from(mapaCategorias.values())
            .sort((a, b) => b.total - a.total)
            .slice(0, 12);

        const porUbicacion = Array.from(mapaUbicaciones.entries())
            .map(([nombre, total]) => ({ nombre, total }))
            .sort((a, b) => b.total - a.total)
            .slice(0, 10);

        const porMarca = Array.from(mapaMarcas.entries())
            .map(([nombre, total]) => ({ nombre, total }))
            .sort((a, b) => b.total - a.total)
            .slice(0, 10);

        // 3. Colaboradores y Actas (SharePoint vs PDF)
        const colaboradores = db.prepare(`
            SELECT id, nombre, documento, area, sede, estado
            FROM colaboradores
        `).all();

        const actas = db.prepare(`
            SELECT id, colaborador_id, producto_id, usuario_nombre, usuario_documento,
                   COALESCE(tipo, 'pdf') AS tipo, url_externa
            FROM actas_usuario
        `).all();

        const productosTodos = (categoriaId || ubicacionId)
            ? db.prepare("SELECT id, responsable_nombre, responsable_documento, estado FROM productos").all()
            : productos;

        const docsConEquipo = new Set();
        const nombresConEquipo = new Set();
        for (const p of productosTodos) {
            if (normalizarEstadoProducto(p.estado) === "BAJA") continue;
            const d = String(p.responsable_documento || "").trim().toLowerCase();
            const n = String(p.responsable_nombre || "").trim().toLowerCase();
            if (d) docsConEquipo.add(d);
            if (n) nombresConEquipo.add(n);
        }

        const actasPorColabId = new Set();
        const actasPorDoc = new Set();
        const actasPorNom = new Set();
        const actasPorProdId = new Set();
        let actasSharePoint = 0;
        let actasPdf = 0;

        for (const a of actas) {
            if (a.tipo === "url" || a.url_externa) actasSharePoint++;
            else actasPdf++;

            if (a.colaborador_id) actasPorColabId.add(Number(a.colaborador_id));
            if (a.producto_id) actasPorProdId.add(Number(a.producto_id));
            const d = String(a.usuario_documento || "").trim().toLowerCase();
            const n = String(a.usuario_nombre || "").trim().toLowerCase();
            if (d) actasPorDoc.add(d);
            if (n) actasPorNom.add(n);
        }

        let colabActivos = 0;
        let colabInactivos = 0;
        let colabConEquipo = 0;
        let colabSinEquipo = 0;
        let colabInactivosConEquipo = 0;
        let colabConEquipoYActa = 0;
        const mapaAreas = new Map();

        for (const c of colaboradores) {
            const esActivo = String(c.estado || "ACTIVO").toUpperCase() === "ACTIVO";
            const d = String(c.documento || "").trim().toLowerCase();
            const n = String(c.nombre || "").trim().toLowerCase();
            const tieneEquipo = (d && docsConEquipo.has(d)) || (n && nombresConEquipo.has(n));
            const tieneActa = actasPorColabId.has(Number(c.id))
                || (d && actasPorDoc.has(d))
                || (n && actasPorNom.has(n));

            if (esActivo) {
                colabActivos++;
                if (tieneEquipo) {
                    colabConEquipo++;
                    if (tieneActa) colabConEquipoYActa++;
                } else {
                    colabSinEquipo++;
                }
                const areaNom = String(c.area || "").trim() || "Sin área";
                mapaAreas.set(areaNom, (mapaAreas.get(areaNom) || 0) + 1);
            } else {
                colabInactivos++;
                if (tieneEquipo) colabInactivosConEquipo++;
            }
        }

        // Cobertura de actas sobre equipos asignados (si no hay colaboradores cargados, calcula sobre equipos)
        let equiposAsignadosConActa = 0;
        for (const p of productos) {
            if (normalizarEstadoProducto(p.estado) !== "ASIGNADO") continue;
            const d = String(p.responsable_documento || "").trim().toLowerCase();
            const n = String(p.responsable_nombre || "").trim().toLowerCase();
            const cubierta = actasPorProdId.has(Number(p.id))
                || (d && actasPorDoc.has(d))
                || (n && actasPorNom.has(n));
            if (cubierta) equiposAsignadosConActa++;
        }

        const coberturaActas = estadosConteo.ASIGNADO > 0
            ? Math.round((equiposAsignadosConActa / estadosConteo.ASIGNADO) * 100)
            : (colabConEquipo > 0 ? Math.round((colabConEquipoYActa / colabConEquipo) * 100) : 0);

        const porArea = Array.from(mapaAreas.entries())
            .map(([nombre, total]) => ({ nombre, total }))
            .sort((a, b) => b.total - a.total)
            .slice(0, 8);

        // 4. Productos Agrupables (Stock y alertas)
        const agrupables = db.prepare(`
            SELECT
                pa.id,
                pa.nombre,
                pa.unidad,
                pa.cantidad,
                pa.minimo_stock,
                pa.estado,
                COALESCE(c.nombre, 'Sin categoría') AS categoria_nombre
            FROM productos_agrupables pa
            LEFT JOIN categorias c ON pa.categoria_id = c.id
            WHERE UPPER(COALESCE(pa.estado, 'ACTIVO')) = 'ACTIVO'
        `).all();

        let agrupTotalUnidades = 0;
        let agrupStockBajo = 0;
        let agrupAgotados = 0;
        const alertasStock = [];

        for (const ag of agrupables) {
            const cant = Number(ag.cantidad) || 0;
            const min = Number(ag.minimo_stock) || 0;
            agrupTotalUnidades += cant;
            if (cant <= 0) {
                agrupAgotados++;
                alertasStock.push({ ...ag, nivel: "AGOTADO" });
            } else if (min > 0 && cant <= min) {
                agrupStockBajo++;
                alertasStock.push({ ...ag, nivel: "BAJO" });
            }
        }
        alertasStock.sort((a, b) => (Number(a.cantidad) || 0) - (Number(b.cantidad) || 0));

        // 5. Facturas de proveedores y avance de recepción
        const facturas = db.prepare(`
            SELECT
                f.id,
                f.numero_factura,
                f.proveedor,
                f.mes,
                COUNT(fi.id) AS total_items,
                SUM(CASE WHEN fi.recibido = 1 THEN 1 ELSE 0 END) AS recibidos
            FROM facturas f
            LEFT JOIN factura_items fi ON fi.factura_id = f.id
            GROUP BY f.id
            ORDER BY f.id DESC
        `).all();

        let facturasItemsTotal = 0;
        let facturasItemsRecibidos = 0;
        for (const f of facturas) {
            facturasItemsTotal += Number(f.total_items) || 0;
            facturasItemsRecibidos += Number(f.recibidos) || 0;
        }
        const facturasItemsPendientes = Math.max(0, facturasItemsTotal - facturasItemsRecibidos);
        const porcentajeRecepcion = facturasItemsTotal > 0
            ? Math.round((facturasItemsRecibidos / facturasItemsTotal) * 100)
            : 0;

        // 6. Tendencia de Movimientos (Historial + Historial Agrupables)
        const diasNum = periodoParam === "todo" ? null : Math.max(7, Math.min(365, Number(periodoParam) || 30));
        const agruparPorMes = !diasNum || diasNum > 60;
        const filtroFechaSQL = diasNum ? `WHERE datetime(fecha) >= datetime('now', '-${diasNum} days')` : "";

        const histEquipos = db.prepare(`
            SELECT accion, fecha FROM historial ${filtroFechaSQL}
        `).all();
        const histAgrup = db.prepare(`
            SELECT accion, fecha FROM historial_agrupables ${filtroFechaSQL}
        `).all();

        const serieMapa = new Map();
        const accionesMapa = new Map();

        function sumarEvento(fechaStr, accionStr) {
            const f = String(fechaStr || "").trim();
            if (!f) return;
            const clave = agruparPorMes ? f.slice(0, 7) : f.slice(0, 10);
            if (!clave) return;
            serieMapa.set(clave, (serieMapa.get(clave) || 0) + 1);
            const acc = String(accionStr || "MOVIMIENTO").trim().toUpperCase();
            accionesMapa.set(acc, (accionesMapa.get(acc) || 0) + 1);
        }

        for (const h of histEquipos) sumarEvento(h.fecha, h.accion);
        for (const h of histAgrup) sumarEvento(h.fecha, h.accion);

        const serieMovimientos = Array.from(serieMapa.entries())
            .map(([etiqueta, total]) => ({ etiqueta, total }))
            .sort((a, b) => a.etiqueta.localeCompare(b.etiqueta))
            .slice(-16);

        const porAccion = Array.from(accionesMapa.entries())
            .map(([accion, total]) => ({ accion, total }))
            .sort((a, b) => b.total - a.total)
            .slice(0, 8);

        res.json({
            ok: true,
            generado_en: new Date().toISOString(),
            filtros: {
                periodo: periodoParam,
                categoria_id: categoriaId,
                ubicacion_id: ubicacionId,
                categorias: categoriasLista,
                ubicaciones: ubicacionesLista
            },
            resumen: {
                total_equipos: totalEquipos,
                disponibles: estadosConteo.DISPONIBLE,
                asignados: estadosConteo.ASIGNADO,
                mantenimiento: estadosConteo.MANTENIMIENTO,
                bajas: estadosConteo.BAJA,
                otros: estadosConteo.OTRO,
                tasa_asignacion: tasaAsignacion,
                colaboradores_total: colaboradores.length,
                colaboradores_activos: colabActivos,
                colaboradores_inactivos: colabInactivos,
                colaboradores_con_equipo: colabConEquipo,
                colaboradores_sin_equipo: colabSinEquipo,
                colaboradores_inactivos_con_equipo: colabInactivosConEquipo,
                actas_total: actas.length,
                actas_sharepoint: actasSharePoint,
                actas_pdf: actasPdf,
                cobertura_actas: coberturaActas,
                equipos_asignados_con_acta: equiposAsignadosConActa,
                agrupables_items: agrupables.length,
                agrupables_unidades: agrupTotalUnidades,
                agrupables_stock_bajo: agrupStockBajo,
                agrupables_agotados: agrupAgotados,
                facturas_total: facturas.length,
                facturas_items_total: facturasItemsTotal,
                facturas_items_recibidos: facturasItemsRecibidos,
                facturas_items_pendientes: facturasItemsPendientes,
                porcentaje_recepcion: porcentajeRecepcion,
                movimientos_periodo: histEquipos.length + histAgrup.length
            },
            distribucion: {
                estados: [
                    { clave: "DISPONIBLE", nombre: "Disponibles", total: estadosConteo.DISPONIBLE, color: "#10b981" },
                    { clave: "ASIGNADO", nombre: "Asignados", total: estadosConteo.ASIGNADO, color: "#4f46e5" },
                    { clave: "MANTENIMIENTO", nombre: "Mantenimiento", total: estadosConteo.MANTENIMIENTO, color: "#f59e0b" },
                    { clave: "BAJA", nombre: "Dados de baja", total: estadosConteo.BAJA, color: "#ef4444" },
                    ...(estadosConteo.OTRO > 0 ? [{ clave: "OTRO", nombre: "Otros", total: estadosConteo.OTRO, color: "#64748b" }] : [])
                ],
                por_categoria: porCategoria,
                por_ubicacion: porUbicacion,
                por_marca: porMarca,
                por_area: porArea
            },
            garantias,
            agrupables_alertas: alertasStock.slice(0, 10),
            facturas_recientes: facturas.slice(0, 8),
            actividad: {
                agrupacion: agruparPorMes ? "mes" : "dia",
                serie: serieMovimientos,
                por_accion: porAccion
            }
        });
    } catch (error) {
        console.error("Error generando estadísticas:", error);
        res.status(500).json({
            ok: false,
            mensaje: "No se pudieron calcular las estadísticas del inventario."
        });
    }
});

module.exports = router;
