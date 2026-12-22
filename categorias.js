const express = require("express");
const router = express.Router();

const db = require("../database");

const {
    verificarToken,
    requierePermiso
} = require("./authMiddleware");


// =====================================
// GET /api/categorias
// Obtener todas las categorías
// REQUIERE: CATEGORIAS_VER
// =====================================

router.get(
    "/",
    verificarToken,
    requierePermiso("CATEGORIAS_VER"),
    (req, res) => {

    try {

        const categorias = db.prepare(`
            SELECT
                id,
                nombre,
                descripcion,
                estado,
                fecha_creacion
            FROM categorias
            ORDER BY nombre ASC
        `).all();

        res.json({
            ok: true,
            categorias: categorias
        });

    } catch (error) {

        console.error(
            "Error obteniendo categorías:",
            error
        );

        res.status(500).json({
            ok: false,
            mensaje: "Error obteniendo las categorías."
        });

    }

});


// =====================================
// POST /api/categorias
// Crear categoría
// REQUIERE: CATEGORIAS_CREAR
// =====================================

router.post(
    "/",
    verificarToken,
    requierePermiso("CATEGORIAS_CREAR"),
    (req, res) => {

    try {

        const {
            nombre,
            descripcion
        } = req.body;


        // -----------------------------
        // VALIDACIÓN
        // -----------------------------

        if (!nombre || !nombre.trim()) {

            return res.status(400).json({
                ok: false,
                mensaje:
                    "El nombre de la categoría es obligatorio."
            });

        }


        const nombreLimpio =
            nombre.trim();

        const descripcionLimpia =
            descripcion
                ? descripcion.trim()
                : null;


        // -----------------------------
        // COMPROBAR DUPLICADO
        // -----------------------------

        const existente =
            db.prepare(`
                SELECT id
                FROM categorias
                WHERE LOWER(nombre) = LOWER(?)
            `).get(nombreLimpio);


        if (existente) {

            return res.status(409).json({
                ok: false,
                mensaje: "La categoría ya existe."
            });

        }


        // -----------------------------
        // INSERTAR
        // -----------------------------

        const resultado =
            db.prepare(`
                INSERT INTO categorias (
                    nombre,
                    descripcion
                )
                VALUES (?, ?)
            `).run(
                nombreLimpio,
                descripcionLimpia
            );


        // -----------------------------
        // OBTENER REGISTRO CREADO
        // -----------------------------

        const categoria =
            db.prepare(`
                SELECT
                    id,
                    nombre,
                    descripcion,
                    estado,
                    fecha_creacion
                FROM categorias
                WHERE id = ?
            `).get(
                resultado.lastInsertRowid
            );


        res.status(201).json({
            ok: true,
            mensaje:
                "Categoría creada correctamente.",
            categoria: categoria
        });


    } catch (error) {

        console.error(
            "Error creando categoría:",
            error
        );

        res.status(500).json({
            ok: false,
            mensaje:
                "Error creando la categoría."
        });

    }

});


// =====================================
// PUT /api/categorias/:id
// Editar categoría
// =====================================

router.put(
    "/:id",
    verificarToken,
    requierePermiso("CATEGORIAS_EDITAR"),
    (req, res) => {

    try {

        const id =
            Number(req.params.id);

        const {
            nombre,
            descripcion
        } = req.body;


        // -----------------------------
        // VALIDAR ID
        // -----------------------------

        if (!id) {

            return res.status(400).json({
                ok: false,
                mensaje:
                    "ID de categoría inválido."
            });

        }


        // -----------------------------
        // VALIDAR NOMBRE
        // -----------------------------

        if (!nombre || !nombre.trim()) {

            return res.status(400).json({
                ok: false,
                mensaje:
                    "El nombre de la categoría es obligatorio."
            });

        }


        // -----------------------------
        // COMPROBAR EXISTENCIA
        // -----------------------------

        const existente =
            db.prepare(`
                SELECT id
                FROM categorias
                WHERE id = ?
            `).get(id);


        if (!existente) {

            return res.status(404).json({
                ok: false,
                mensaje:
                    "Categoría no encontrada."
            });

        }


        // -----------------------------
        // COMPROBAR DUPLICADO
        // -----------------------------

        const duplicada =
            db.prepare(`
                SELECT id
                FROM categorias
                WHERE LOWER(nombre) = LOWER(?)
                AND id != ?
            `).get(
                nombre.trim(),
                id
            );


        if (duplicada) {

            return res.status(409).json({
                ok: false,
                mensaje:
                    "Ya existe otra categoría con ese nombre."
            });

        }


        // -----------------------------
        // ACTUALIZAR
        // -----------------------------

        db.prepare(`
            UPDATE categorias
            SET
                nombre = ?,
                descripcion = ?
            WHERE id = ?
        `).run(
            nombre.trim(),
            descripcion
                ? descripcion.trim()
                : null,
            id
        );


        // -----------------------------
        // OBTENER CATEGORÍA ACTUALIZADA
        // -----------------------------

        const categoria =
            db.prepare(`
                SELECT
                    id,
                    nombre,
                    descripcion,
                    estado,
                    fecha_creacion
                FROM categorias
                WHERE id = ?
            `).get(id);


        res.json({
            ok: true,
            mensaje:
                "Categoría actualizada correctamente.",
            categoria: categoria
        });


    } catch (error) {

        console.error(
            "Error actualizando categoría:",
            error
        );

        res.status(500).json({
            ok: false,
            mensaje:
                "Error actualizando la categoría."
        });

    }

});


// =====================================
// PATCH /api/categorias/:id
// Cambiar estado
// =====================================

router.patch(
    "/:id",
    verificarToken,
    requierePermiso("CATEGORIAS_ESTADO"),
    (req, res) => {

    try {

        const id =
            Number(req.params.id);

        const {
            estado
        } = req.body;


        // -----------------------------
        // ESTADOS PERMITIDOS
        // -----------------------------

        const estadosPermitidos = [
            "ACTIVO",
            "INACTIVO"
        ];


        if (
            !estadosPermitidos.includes(estado)
        ) {

            return res.status(400).json({
                ok: false,
                mensaje:
                    "Estado de categoría inválido."
            });

        }


        // -----------------------------
        // ACTUALIZAR ESTADO
        // -----------------------------

        const resultado =
            db.prepare(`
                UPDATE categorias
                SET estado = ?
                WHERE id = ?
            `).run(
                estado,
                id
            );


        if (resultado.changes === 0) {

            return res.status(404).json({
                ok: false,
                mensaje:
                    "Categoría no encontrada."
            });

        }


        res.json({
            ok: true,
            mensaje:
                "Estado de categoría actualizado."
        });


    } catch (error) {

        console.error(
            "Error cambiando estado:",
            error
        );

        res.status(500).json({
            ok: false,
            mensaje:
                "Error actualizando el estado."
        });

    }

});


module.exports = router;