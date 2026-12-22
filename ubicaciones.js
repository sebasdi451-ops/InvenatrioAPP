const express = require("express");

const router = express.Router();

const db = require("../database");

const {
    verificarToken,
    requierePermiso
} = require("./authMiddleware");


// =========================================================
// GET /api/ubicaciones
// REQUIERE: UBICACIONES_VER
// =========================================================

router.get(
    "/",
    verificarToken,
    requierePermiso("UBICACIONES_VER"),
    (req, res) => {

    try {

        const ubicaciones = db.prepare(`
            SELECT
                id,
                nombre,
                descripcion,
                estado,
                fecha_creacion
            FROM ubicaciones
            ORDER BY nombre ASC
        `).all();

        res.json({
            ok: true,
            ubicaciones
        });

    } catch (error) {

        console.error(
            "Error obteniendo ubicaciones:",
            error
        );

        res.status(500).json({
            ok: false,
            mensaje: "Error obteniendo ubicaciones."
        });

    }

});


// =========================================================
// POST /api/ubicaciones
// REQUIERE: UBICACIONES_CREAR
// =========================================================

router.post(
    "/",
    verificarToken,
    requierePermiso("UBICACIONES_CREAR"),
    (req, res) => {

    try {

        const {
            nombre,
            descripcion
        } = req.body;


        // -----------------------------------------------
        // VALIDACIÓN
        // -----------------------------------------------

        if (!nombre || !nombre.trim()) {

            return res.status(400).json({
                ok: false,
                mensaje:
                    "El nombre de la ubicación es obligatorio."
            });

        }


        const nombreLimpio =
            nombre.trim();


        // -----------------------------------------------
        // COMPROBAR DUPLICADO
        // -----------------------------------------------

        const existe =
            db.prepare(`
                SELECT id
                FROM ubicaciones
                WHERE LOWER(nombre) = LOWER(?)
            `).get(nombreLimpio);


        if (existe) {

            return res.status(409).json({
                ok: false,
                mensaje:
                    "La ubicación ya existe."
            });

        }


        // -----------------------------------------------
        // INSERTAR
        // -----------------------------------------------

        const resultado =
            db.prepare(`
                INSERT INTO ubicaciones (
                    nombre,
                    descripcion
                )
                VALUES (?, ?)
            `).run(
                nombreLimpio,
                descripcion
                    ? descripcion.trim()
                    : null
            );


        // -----------------------------------------------
        // OBTENER UBICACIÓN CREADA
        // -----------------------------------------------

        const ubicacion =
            db.prepare(`
                SELECT
                    id,
                    nombre,
                    descripcion,
                    estado,
                    fecha_creacion
                FROM ubicaciones
                WHERE id = ?
            `).get(
                resultado.lastInsertRowid
            );


        res.status(201).json({
            ok: true,
            mensaje:
                "Ubicación creada correctamente.",
            ubicacion
        });

    } catch (error) {

        console.error(
            "Error creando ubicación:",
            error
        );

        res.status(500).json({
            ok: false,
            mensaje:
                "Error creando ubicación."
        });

    }

});


module.exports = router;