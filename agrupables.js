
const express = require("express");
const router = express.Router();
const db = require("../database");

const {
    verificarToken
} = require("./authMiddleware");

// =====================================
// LISTAR PRODUCTOS AGRUPABLES
// =====================================

router.get(
    "/",
    verificarToken,
    (req, res) => {
        try {
            const agrupables = db.prepare(`
                SELECT
                    pa.id,
                    pa.nombre,
                    pa.descripcion,
                    pa.categoria_id,
                    c.nombre AS categoria,
                    pa.unidad,
                    pa.cantidad,
                    pa.minimo_stock,
                    CASE WHEN pa.minimo_stock > 0 AND pa.cantidad <= pa.minimo_stock THEN 1 ELSE 0 END AS stock_bajo,
                    pa.estado,
                    pa.fecha_registro
                FROM productos_agrupables pa
LEFT JOIN categorias c
    ON pa.categoria_id = c.id
ORDER BY CASE WHEN pa.estado = 'INACTIVO' THEN 1 ELSE 0 END ASC, pa.nombre ASC
            `).all();

            res.json({
                ok: true,
                agrupables
            });
        } catch (error) {
            console.error(
                "Error consultando productos agrupables:",
                error
            );

            res.status(500).json({
                ok: false,
                mensaje: "No se pudieron consultar los productos agrupables."
            });
        }
    }
);

// =====================================
// CREAR PRODUCTO AGRUPABLE
// =====================================

router.post(
    "/",
    verificarToken,
    (req, res) => {
        try {
            const {
                nombre,
                descripcion,
                categoria_id,
                unidad,
                cantidad,
                minimo_stock
            } = req.body;

            if (
                typeof nombre !== "string" ||
                !nombre.trim()
            ) {
                return res.status(400).json({
                    ok: false,
                    mensaje: "El nombre es obligatorio."
                });
            }

            const minimoStock = minimo_stock === undefined ? 0 : Number(minimo_stock);
            if (!Number.isInteger(minimoStock) || minimoStock < 0) {
                return res.status(400).json({ ok: false, mensaje: "El mínimo de existencias debe ser un entero igual o mayor que 0." });
            }

            const cantidadInicial =
                cantidad === undefined ||
                cantidad === null ||
                cantidad === ""
                    ? 0
                    : Number(cantidad);

            if (
                !Number.isInteger(cantidadInicial) ||
                cantidadInicial < 0
            ) {
                return res.status(400).json({
                    ok: false,
                    mensaje: "La cantidad debe ser un número entero igual o mayor que 0."
                });
            }

            const crear = db.transaction(() => {
                const resultado = db.prepare(`
                    INSERT INTO productos_agrupables (
                        nombre,
                        descripcion,
                        categoria_id,
                        unidad,
                        cantidad,
                        minimo_stock
                    )
                    VALUES (?, ?, ?, ?, ?, ?)
                `).run(
                    nombre.trim(),
                    descripcion || null,
                    categoria_id || null,
                    unidad || "UNIDAD",
                    cantidadInicial,
                    minimoStock
                );

                const id = Number(resultado.lastInsertRowid);

                db.prepare(`
                    INSERT INTO historial_agrupables (
                        agrupable_id,
                        usuario_id,
                        accion,
                        cantidad_anterior,
                        cantidad_movimiento,
                        cantidad_nueva,
                        descripcion
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                `).run(
                    id,
                    req.usuario.id,
                    "CREACION",
                    0,
                    cantidadInicial,
                    cantidadInicial,
                    "Creación de producto agrupable."
                );

                return id;
            });

            const id = crear();

            const agrupable = db.prepare(`
                SELECT
                    pa.id,
                    pa.nombre,
                    pa.descripcion,
                    pa.categoria_id,
                    c.nombre AS categoria,
                    pa.unidad,
                    pa.cantidad,
                    pa.minimo_stock,
                    CASE WHEN pa.minimo_stock > 0 AND pa.cantidad <= pa.minimo_stock THEN 1 ELSE 0 END AS stock_bajo,
                    pa.estado,
                    pa.fecha_registro
                FROM productos_agrupables pa
                LEFT JOIN categorias c
                    ON pa.categoria_id = c.id
                WHERE pa.id = ?
            `).get(id);

            res.status(201).json({
                ok: true,
                mensaje: "Producto agrupable creado correctamente.",
                agrupable
            });
        } catch (error) {
            console.error(
                "Error creando producto agrupable:",
                error
            );

            res.status(500).json({
                ok: false,
                mensaje: "No se pudo crear el producto agrupable."
            });
        }
    }
);

// =====================================
// EDITAR PRODUCTO AGRUPABLE
// =====================================

router.put(
    "/:id",
    verificarToken,
    (req, res) => {
        try {
            const id = Number(req.params.id);

            if (!Number.isInteger(id) || id <= 0) {
                return res.status(400).json({
                    ok: false,
                    mensaje: "ID inválido."
                });
            }

            const existente = db.prepare(`
                SELECT *
                FROM productos_agrupables
                WHERE id = ?
            `).get(id);

            if (!existente) {
                return res.status(404).json({
                    ok: false,
                    mensaje: "Producto agrupable no encontrado."
                });
            }

            const {
                nombre,
                descripcion,
                categoria_id,
                unidad,
                cantidad,
                minimo_stock
            } = req.body;

            if (
                typeof nombre !== "string" ||
                !nombre.trim()
            ) {
                return res.status(400).json({
                    ok: false,
                    mensaje: "El nombre es obligatorio."
                });
            }

            const cantidadNueva =
                cantidad === undefined ||
                cantidad === null ||
                cantidad === ""
                    ? existente.cantidad
                    : Number(cantidad);

            if (
                !Number.isInteger(cantidadNueva) ||
                cantidadNueva < 0
            ) {
                return res.status(400).json({
                    ok: false,
                    mensaje: "La cantidad debe ser un número entero igual o mayor que 0."
                });
            }

            const diferencia =
                cantidadNueva - existente.cantidad;

            const minimoStock = minimo_stock === undefined ? existente.minimo_stock : Number(minimo_stock);
            if (!Number.isInteger(minimoStock) || minimoStock < 0) {
                return res.status(400).json({ ok: false, mensaje: "El mínimo de existencias debe ser un entero igual o mayor que 0." });
            }

            const actualizar = db.transaction(() => {
                db.prepare(`
                    UPDATE productos_agrupables
                    SET
                        nombre = ?,
                        descripcion = ?,
                        categoria_id = ?,
                        unidad = ?,
                        cantidad = ?,
                        minimo_stock = ?
                    WHERE id = ?
                `).run(
                    nombre.trim(),
                    descripcion || null,
                    categoria_id || null,
                    unidad || "UNIDAD",
                    cantidadNueva,
                    minimoStock,
                    id
                );

                if (diferencia !== 0) {
                    db.prepare(`
                        INSERT INTO historial_agrupables (
                            agrupable_id,
                            usuario_id,
                            accion,
                            cantidad_anterior,
                            cantidad_movimiento,
                            cantidad_nueva,
                            descripcion
                        )
                        VALUES (?, ?, ?, ?, ?, ?, ?)
                    `).run(
                        id,
                        req.usuario.id,
                        "AJUSTE",
                        existente.cantidad,
                        diferencia,
                        cantidadNueva,
                        "Ajuste manual de cantidad."
                    );
                }
            });

            actualizar();

            const agrupable = db.prepare(`
                SELECT
                    pa.id,
                    pa.nombre,
                    pa.descripcion,
                    pa.categoria_id,
                    c.nombre AS categoria,
                    pa.unidad,
                    pa.cantidad,
                    pa.minimo_stock,
                    CASE WHEN pa.minimo_stock > 0 AND pa.cantidad <= pa.minimo_stock THEN 1 ELSE 0 END AS stock_bajo,
                    pa.estado,
                    pa.fecha_registro
                FROM productos_agrupables pa
                LEFT JOIN categorias c
                    ON pa.categoria_id = c.id
                WHERE pa.id = ?
            `).get(id);

            res.json({
                ok: true,
                mensaje: "Producto agrupable actualizado correctamente.",
                agrupable
            });
        } catch (error) {
            console.error(
                "Error editando producto agrupable:",
                error
            );

            res.status(500).json({
                ok: false,
                mensaje: "No se pudo editar el producto agrupable."
            });
        }
    }
);

// =====================================
// CAMBIAR CANTIDAD (+ / -)
// =====================================

router.patch(
    "/:id/cantidad",
    verificarToken,
    (req, res) => {
        try {
            const id = Number(req.params.id);
            const cambio = Number(req.body.cambio);

            if (!Number.isInteger(id) || id <= 0) {
                return res.status(400).json({
                    ok: false,
                    mensaje: "ID inválido."
                });
            }

            if (
                !Number.isInteger(cambio) ||
                cambio === 0
            ) {
                return res.status(400).json({
                    ok: false,
                    mensaje: "El cambio de cantidad no es válido."
                });
            }

            const agrupable = db.prepare(`
                SELECT *
                FROM productos_agrupables
                WHERE id = ?
            `).get(id);

            if (!agrupable) {
                return res.status(404).json({
                    ok: false,
                    mensaje: "Producto agrupable no encontrado."
                });
            }

            const cantidadAnterior = agrupable.cantidad;
            const nuevaCantidad = cantidadAnterior + cambio;

            if (nuevaCantidad < 0) {
                return res.status(400).json({
                    ok: false,
                    mensaje: "La cantidad no puede ser menor que 0."
                });
            }

            const accion =
                cambio > 0 ? "ENTRADA" : "SALIDA";

            const movimiento = db.transaction(() => {
                db.prepare(`
                    UPDATE productos_agrupables
                    SET cantidad = ?
                    WHERE id = ?
                `).run(nuevaCantidad, id);

                db.prepare(`
                    INSERT INTO historial_agrupables (
                        agrupable_id,
                        usuario_id,
                        accion,
                        cantidad_anterior,
                        cantidad_movimiento,
                        cantidad_nueva,
                        descripcion
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                `).run(
                    id,
                    req.usuario.id,
                    accion,
                    cantidadAnterior,
                    cambio,
                    nuevaCantidad,
                    accion === "ENTRADA"
                        ? "Entrada de cantidad."
                        : "Salida de cantidad."
                );
            });

            movimiento();

            const actualizado = db.prepare(`
                SELECT
                    pa.id,
                    pa.nombre,
                    pa.descripcion,
                    pa.categoria_id,
                    c.nombre AS categoria,
                    pa.unidad,
                    pa.cantidad,
                    pa.estado,
                    pa.fecha_registro
                FROM productos_agrupables pa
                LEFT JOIN categorias c
                    ON pa.categoria_id = c.id
                WHERE pa.id = ?
            `).get(id);

            res.json({
                ok: true,
                mensaje: cambio > 0
                    ? "Cantidad aumentada correctamente."
                    : "Cantidad reducida correctamente.",
                agrupable: actualizado
            });
        } catch (error) {
            console.error(
                "Error cambiando cantidad:",
                error
            );

            res.status(500).json({
                ok: false,
                mensaje: "No se pudo cambiar la cantidad."
            });
        }
    }
);

// =====================================
// ELIMINAR PRODUCTO AGRUPABLE
// =====================================


router.delete(
    "/:id",
    verificarToken,
    (req, res) => {
        try {
            const id = Number(req.params.id);

            if (!Number.isInteger(id) || id <= 0) {
                return res.status(400).json({
                    ok: false,
                    mensaje: "ID inválido."
                });
            }

            const existente = db.prepare(`
                SELECT *
                FROM productos_agrupables
                WHERE id = ?
            `).get(id);

            if (!existente) {
                return res.status(404).json({
                    ok: false,
                    mensaje: "Producto agrupable no encontrado."
                });
            }

            if (existente.estado === "INACTIVO") {
                return res.json({
                    ok: true,
                    mensaje: "El producto ya estaba desactivado."
                });
            }

            db.prepare(`
                UPDATE productos_agrupables
                SET estado = 'INACTIVO'
                WHERE id = ?
            `).run(id);

            db.prepare(`
                INSERT INTO historial_agrupables (
                    agrupable_id,
                    usuario_id,
                    accion,
                    cantidad_anterior,
                    cantidad_movimiento,
                    cantidad_nueva,
                    descripcion
                )
                VALUES (?, ?, ?, ?, ?, ?, ?)
            `).run(
                id,
                req.usuario.id,
                "BAJA",
                existente.cantidad,
                0,
                existente.cantidad,
                "Producto agrupable desactivado."
            );

            res.json({
                ok: true,
                mensaje: "Producto agrupable desactivado correctamente."
            });

        } catch (error) {
            console.error(
                "Error desactivando producto agrupable:",
                error
            );

            res.status(500).json({
                ok: false,
                mensaje: "No se pudo desactivar el producto agrupable."
            });
        }
    }
);


module.exports = router;
