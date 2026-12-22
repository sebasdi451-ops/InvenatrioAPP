
const express = require("express");
const router = express.Router();
const db = require("../database");

const {
    verificarToken,
    requierePermiso
} = require("./authMiddleware");

// =====================================
// CONSULTAR HISTORIAL COMPLETO
// =====================================

router.get(
    "/",
    verificarToken,
    requierePermiso("HISTORIAL_VER"),
    (req, res) => {
        try {
            const historial = db.prepare(`
                SELECT
                    h.id,
                    'PRODUCTO' AS tipo,
                    h.producto_id AS elemento_id,
                    p.nombre AS producto,
                    h.usuario_id,
                    u.nombre AS usuario,
                    h.accion,
                    h.descripcion,
                    h.fecha,
                    NULL AS cantidad_anterior,
                    NULL AS cantidad_movimiento,
                    NULL AS cantidad_nueva,
                    NULL AS unidad
                FROM historial h
                INNER JOIN productos p
                    ON h.producto_id = p.id
                INNER JOIN usuarios u
                    ON h.usuario_id = u.id

                UNION ALL

                SELECT
                    ha.id,
                    'AGRUPABLE' AS tipo,
                    ha.agrupable_id AS elemento_id,
                    pa.nombre AS producto,
                    ha.usuario_id,
                    u.nombre AS usuario,
                    ha.accion,
                    ha.descripcion,
                    ha.fecha,
                    ha.cantidad_anterior,
                    ha.cantidad_movimiento,
                    ha.cantidad_nueva,
                    pa.unidad AS unidad
                FROM historial_agrupables ha
                LEFT JOIN productos_agrupables pa
                    ON ha.agrupable_id = pa.id
                INNER JOIN usuarios u
                    ON ha.usuario_id = u.id

                ORDER BY fecha DESC
            `).all();

            res.json({
                ok: true,
                historial
            });

        } catch (error) {
            console.error(
                "Error consultando historial:",
                error
            );

            res.status(500).json({
                ok: false,
                mensaje: "No se pudo consultar el historial."
            });
        }
    }
);

module.exports = router;
