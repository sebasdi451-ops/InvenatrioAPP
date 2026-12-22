const express = require("express");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");

const db = require("../database");
const {
    verificarToken,
    verificarAdmin,
    requierePermiso
} = require("./authMiddleware");

const router = express.Router();


// =========================================================
// GET /api/admin/usuarios
// LISTAR USUARIOS
// =========================================================

router.get(
    "/usuarios",
    verificarToken,
    requierePermiso("USUARIOS_VER"),
    (req, res) => {

        try {

            const usuarios = db.prepare(`
                SELECT
                    id,
                    nombre,
                    correo,
                    rol,
                    estado,
                    fecha_creacion
                FROM usuarios
                ORDER BY id DESC
            `).all();

            return res.json({
                ok: true,
                usuarios
            });

        } catch (error) {

            console.error(
                "Error obteniendo usuarios:",
                error
            );

            return res.status(500).json({
                ok: false,
                mensaje: "Error al obtener los usuarios."
            });

        }

    }
);


// =========================================================
// GET /api/admin/permisos
// LISTAR PERMISOS DISPONIBLES
// =========================================================

router.get(
    "/permisos",
    verificarToken,
    verificarAdmin,
    (req, res) => {

        try {

            const permisos = db.prepare(`
                SELECT
                    id,
                    codigo,
                    nombre,
                    descripcion,
                    estado
                FROM permisos
                WHERE estado = 'ACTIVO'
                ORDER BY id
            `).all();

            return res.json({
                ok: true,
                permisos
            });

        } catch (error) {

            console.error(
                "Error obteniendo permisos:",
                error
            );

            return res.status(500).json({
                ok: false,
                mensaje: "Error al obtener los permisos."
            });

        }

    }
);


// =========================================================
// GET /api/admin/usuarios/:id/permisos
// OBTENER PERMISOS DE UN USUARIO
// =========================================================

router.get(
    "/usuarios/:id/permisos",
    verificarToken,
    verificarAdmin,
    (req, res) => {

        try {

            const usuario = db.prepare(`
                SELECT
                    id,
                    nombre,
                    correo,
                    rol,
                    estado
                FROM usuarios
                WHERE id = ?
            `).get(req.params.id);

            if (!usuario) {

                return res.status(404).json({
                    ok: false,
                    mensaje: "Usuario no encontrado."
                });

            }

            const permisos = db.prepare(`
                SELECT
                    p.id,
                    p.codigo,
                    p.nombre,
                    p.descripcion
                FROM permisos p
                INNER JOIN usuario_permisos up
                    ON up.permiso_id = p.id
                WHERE up.usuario_id = ?
                  AND p.estado = 'ACTIVO'
                ORDER BY p.id
            `).all(req.params.id);

            return res.json({
                ok: true,
                usuario,
                permisos
            });

        } catch (error) {

            console.error(
                "Error obteniendo permisos del usuario:",
                error
            );

            return res.status(500).json({
                ok: false,
                mensaje:
                    "Error al obtener los permisos del usuario."
            });

        }

    }
);


// =========================================================
// POST /api/admin/usuarios
// CREAR USUARIO
// =========================================================

router.post(
    "/usuarios",
    verificarToken,
    verificarAdmin,
    async (req, res) => {

        try {

            const {
                nombre,
                correo,
                password,
                rol
            } = req.body;


            // ---------------------------------------------
            // VALIDACIONES
            // ---------------------------------------------

            if (
                !nombre ||
                !correo ||
                !password
            ) {

                return res.status(400).json({
                    ok: false,
                    mensaje:
                        "Nombre, correo y contraseña son obligatorios."
                });

            }


            const rolFinal =
                rol === "ADMIN"
                    ? "ADMIN"
                    : "USUARIO";


            // ---------------------------------------------
            // COMPROBAR CORREO
            // ---------------------------------------------

            const usuarioExiste = db.prepare(`
                SELECT id
                FROM usuarios
                WHERE correo = ?
            `).get(correo);

            if (usuarioExiste) {

                return res.status(409).json({
                    ok: false,
                    mensaje:
                        "Ya existe un usuario con ese correo."
                });

            }


            // ---------------------------------------------
            // ENCRIPTAR CONTRASEÑA
            // ---------------------------------------------

            const passwordHash =
                await bcrypt.hash(
                    password,
                    12
                );


            // ---------------------------------------------
            // CREAR USUARIO
            // ---------------------------------------------

            const resultado = db.prepare(`
                INSERT INTO usuarios (
                    nombre,
                    correo,
                    password,
                    rol,
                    estado
                )
                VALUES (?, ?, ?, ?, ?)
            `).run(
                nombre,
                correo,
                passwordHash,
                rolFinal,
                "ACTIVO"
            );


            const usuarioId =
                resultado.lastInsertRowid;


            // ---------------------------------------------
            // SI ES ADMINISTRADOR
            // ASIGNAR TODOS LOS PERMISOS
            // ---------------------------------------------

            if (rolFinal === "ADMIN") {

                const permisos = db.prepare(`
                    SELECT id
                    FROM permisos
                    WHERE estado = 'ACTIVO'
                `).all();

                const asignarPermiso = db.prepare(`
                    INSERT OR IGNORE INTO usuario_permisos (
                        usuario_id,
                        permiso_id
                    )
                    VALUES (?, ?)
                `);

                const asignarTodos =
                    db.transaction(() => {

                        for (
                            const permiso
                            of permisos
                        ) {

                            asignarPermiso.run(
                                usuarioId,
                                permiso.id
                            );

                        }

                    });

                asignarTodos();

            }


            return res.status(201).json({
                ok: true,
                mensaje: "Usuario creado correctamente.",
                usuario: {
                    id: usuarioId,
                    nombre,
                    correo,
                    rol: rolFinal,
                    estado: "ACTIVO"
                }
            });

        } catch (error) {

            console.error(
                "Error creando usuario:",
                error
            );

            return res.status(500).json({
                ok: false,
                mensaje: "Error al crear el usuario."
            });

        }

    }
);


// =========================================================
// PUT /api/admin/usuarios/:id
// EDITAR USUARIO
// =========================================================

router.put(
    "/usuarios/:id",
    verificarToken,
    verificarAdmin,
    async (req, res) => {

        try {

            const id = req.params.id;

            const {
                nombre,
                correo,
                password,
                rol
            } = req.body;


            const usuario = db.prepare(`
                SELECT *
                FROM usuarios
                WHERE id = ?
            `).get(id);

            if (!usuario) {

                return res.status(404).json({
                    ok: false,
                    mensaje: "Usuario no encontrado."
                });

            }


            const rolFinal =
                rol === "ADMIN"
                    ? "ADMIN"
                    : "USUARIO";


            // ---------------------------------------------
            // VALIDAR CORREO
            // ---------------------------------------------

            if (correo) {

                const correoExiste = db.prepare(`
                    SELECT id
                    FROM usuarios
                    WHERE correo = ?
                      AND id != ?
                `).get(
                    correo,
                    id
                );

                if (correoExiste) {

                    return res.status(409).json({
                        ok: false,
                        mensaje:
                            "Ese correo ya pertenece a otro usuario."
                    });

                }

            }


            // ---------------------------------------------
            // ACTUALIZAR DATOS
            // ---------------------------------------------

            let passwordHash =
                usuario.password;

            if (password) {

                passwordHash =
                    await bcrypt.hash(
                        password,
                        12
                    );

            }


            db.prepare(`
                UPDATE usuarios
                SET
                    nombre = ?,
                    correo = ?,
                    password = ?,
                    rol = ?
                WHERE id = ?
            `).run(
                nombre || usuario.nombre,
                correo || usuario.correo,
                passwordHash,
                rolFinal,
                id
            );


            // ---------------------------------------------
            // ADMIN = TODOS LOS PERMISOS
            // ---------------------------------------------

            if (rolFinal === "ADMIN") {

                const permisos = db.prepare(`
                    SELECT id
                    FROM permisos
                    WHERE estado = 'ACTIVO'
                `).all();

                const asignarPermiso = db.prepare(`
                    INSERT OR IGNORE INTO usuario_permisos (
                        usuario_id,
                        permiso_id
                    )
                    VALUES (?, ?)
                `);

                for (
                    const permiso
                    of permisos
                ) {

                    asignarPermiso.run(
                        id,
                        permiso.id
                    );

                }

            }


            const usuarioActualizado =
                db.prepare(`
                    SELECT
                        id,
                        nombre,
                        correo,
                        rol,
                        estado,
                        fecha_creacion
                    FROM usuarios
                    WHERE id = ?
                `).get(id);


            return res.json({
                ok: true,
                mensaje:
                    "Usuario actualizado correctamente.",
                usuario:
                    usuarioActualizado
            });

        } catch (error) {

            console.error(
                "Error actualizando usuario:",
                error
            );

            return res.status(500).json({
                ok: false,
                mensaje:
                    "Error al actualizar el usuario."
            });

        }

    }
);


// =========================================================
// PATCH /api/admin/usuarios/:id/estado
// ACTIVAR / DESACTIVAR USUARIO
// =========================================================

router.patch(
    "/usuarios/:id/estado",
    verificarToken,
    verificarAdmin,
    (req, res) => {

        try {

            const id = req.params.id;

            const {
                estado
            } = req.body;


            if (
                estado !== "ACTIVO" &&
                estado !== "INACTIVO"
            ) {

                return res.status(400).json({
                    ok: false,
                    mensaje:
                        "El estado debe ser ACTIVO o INACTIVO."
                });

            }


            const usuario = db.prepare(`
                SELECT *
                FROM usuarios
                WHERE id = ?
            `).get(id);


            if (!usuario) {

                return res.status(404).json({
                    ok: false,
                    mensaje: "Usuario no encontrado."
                });

            }


            // ---------------------------------------------
            // EVITAR DESACTIVAR AL ÚLTIMO ADMIN
            // ---------------------------------------------

            if (
                usuario.rol === "ADMIN" &&
                estado === "INACTIVO"
            ) {

                const adminsActivos =
                    db.prepare(`
                        SELECT COUNT(*) AS total
                        FROM usuarios
                        WHERE rol = 'ADMIN'
                          AND estado = 'ACTIVO'
                    `).get();

                if (adminsActivos.total <= 1) {

                    return res.status(400).json({
                        ok: false,
                        mensaje:
                            "No puedes desactivar al último administrador activo."
                    });

                }

            }


            db.prepare(`
                UPDATE usuarios
                SET estado = ?
                WHERE id = ?
            `).run(
                estado,
                id
            );


            return res.json({
                ok: true,
                mensaje:
                    estado === "ACTIVO"
                        ? "Usuario activado correctamente."
                        : "Usuario desactivado correctamente."
            });

        } catch (error) {

            console.error(
                "Error cambiando estado del usuario:",
                error
            );

            return res.status(500).json({
                ok: false,
                mensaje:
                    "Error al cambiar el estado del usuario."
            });

        }

    }
);


// =========================================================
// PUT /api/admin/usuarios/:id/permisos
// ACTUALIZAR PERMISOS
// =========================================================

router.put(
    "/usuarios/:id/permisos",
    verificarToken,
    verificarAdmin,
    (req, res) => {

        try {

            const usuarioId =
                req.params.id;

            const {
                permisos
            } = req.body;


            if (!Array.isArray(permisos)) {

                return res.status(400).json({
                    ok: false,
                    mensaje:
                        "Los permisos deben enviarse como un arreglo."
                });

            }


            const usuario = db.prepare(`
                SELECT *
                FROM usuarios
                WHERE id = ?
            `).get(usuarioId);


            if (!usuario) {

                return res.status(404).json({
                    ok: false,
                    mensaje:
                        "Usuario no encontrado."
                });

            }


            // ---------------------------------------------
            // ADMIN SIEMPRE TIENE TODOS LOS PERMISOS
            // ---------------------------------------------

            if (usuario.rol === "ADMIN") {

                return res.status(400).json({
                    ok: false,
                    mensaje:
                        "Los administradores tienen todos los permisos automáticamente."
                });

            }


            // ---------------------------------------------
            // VALIDAR QUE LOS PERMISOS EXISTAN
            // ---------------------------------------------

            const permisosDisponibles =
                db.prepare(`
                    SELECT id
                    FROM permisos
                    WHERE estado = 'ACTIVO'
                `).all();

            const idsDisponibles =
                new Set(
                    permisosDisponibles.map(
                        permiso => permiso.id
                    )
                );


            const permisosValidos =
                permisos.filter(
                    permisoId =>
                        Number.isInteger(
                            Number(permisoId)
                        ) &&
                        idsDisponibles.has(
                            Number(permisoId)
                        )
                );


            // ---------------------------------------------
            // TRANSACCIÓN
            // ---------------------------------------------

            const actualizarPermisos =
                db.transaction(() => {

                    db.prepare(`
                        DELETE FROM usuario_permisos
                        WHERE usuario_id = ?
                    `).run(usuarioId);


                    const insertar =
                        db.prepare(`
                            INSERT INTO usuario_permisos (
                                usuario_id,
                                permiso_id
                            )
                            VALUES (?, ?)
                        `);


                    for (
                        const permisoId
                        of permisosValidos
                    ) {

                        insertar.run(
                            usuarioId,
                            Number(permisoId)
                        );

                    }

                });


            actualizarPermisos();


            return res.json({
                ok: true,
                mensaje:
                    "Permisos actualizados correctamente.",
                permisos:
                    permisosValidos.map(
                        Number
                    )
            });

        } catch (error) {

            console.error(
                "Error actualizando permisos:",
                error
            );

            return res.status(500).json({
                ok: false,
                mensaje:
                    "Error al actualizar los permisos."
            });

        }

    }
);


// =========================================================
// GET /api/admin/respaldo-db
// DESCARGAR ARCHIVO SQLITE (.db)
// =========================================================

router.get(
    "/respaldo-db",
    verificarToken,
    (req, res) => {
        try {
            const fs = require("fs");
            let buffer;
            if (typeof db.serialize === "function") {
                buffer = db.serialize();
            } else if (db.dbPath && fs.existsSync(db.dbPath)) {
                buffer = fs.readFileSync(db.dbPath);
            } else {
                return res.status(404).json({
                    ok: false,
                    mensaje: "No se encontró el archivo de base de datos."
                });
            }

            const fecha = new Date().toISOString().slice(0, 10);
            res.setHeader("Content-Type", "application/octet-stream");
            res.setHeader("Content-Disposition", `attachment; filename="inventario-backup-${fecha}.db"`);
            return res.send(buffer);
        } catch (error) {
            console.error("Error generando respaldo DB:", error);
            return res.status(500).json({
                ok: false,
                mensaje: "Error generando copia de seguridad de la base de datos."
            });
        }
    }
);


// =========================================================
// GET /api/admin/respaldo-json
// EXPORTAR INSTANTÁNEA COMPLETA EN JSON
// =========================================================

router.get(
    "/respaldo-json",
    verificarToken,
    (req, res) => {
        try {
            const categorias = db.prepare("SELECT * FROM categorias ORDER BY id ASC").all();
            const ubicaciones = db.prepare("SELECT * FROM ubicaciones ORDER BY id ASC").all();
            const productos = db.prepare("SELECT * FROM productos ORDER BY id ASC").all();
            const productos_agrupables = db.prepare("SELECT * FROM productos_agrupables ORDER BY id ASC").all();
            const historial = db.prepare("SELECT * FROM historial ORDER BY id ASC").all();
            const historial_agrupables = db.prepare("SELECT * FROM historial_agrupables ORDER BY id ASC").all();

            return res.json({
                ok: true,
                respaldo: {
                    app: "InventarioAPP",
                    version: "1.2.0",
                    fecha_exportacion: new Date().toISOString(),
                    datos: {
                        categorias,
                        ubicaciones,
                        productos,
                        productos_agrupables,
                        historial,
                        historial_agrupables
                    }
                }
            });
        } catch (error) {
            console.error("Error exportando respaldo JSON:", error);
            return res.status(500).json({
                ok: false,
                mensaje: "Error al exportar el respaldo en formato JSON."
            });
        }
    }
);


// =========================================================
// POST /api/admin/restaurar-json
// RESTAURAR COPIA DE SEGURIDAD DESDE JSON
// =========================================================

router.post(
    "/restaurar-json",
    verificarToken,
    (req, res) => {
        try {
            const datos = req.body?.datos || req.body?.respaldo?.datos;
            if (!datos || typeof datos !== "object") {
                return res.status(400).json({
                    ok: false,
                    mensaje: "El archivo de respaldo no tiene un formato válido."
                });
            }

            let totalCategorias = 0;
            let totalUbicaciones = 0;
            let totalProductos = 0;
            let totalAgrupables = 0;

            const restaurarTodo = db.transaction(() => {
                if (Array.isArray(datos.categorias)) {
                    const stmtCat = db.prepare(`
                        INSERT INTO categorias (nombre, descripcion, estado)
                        VALUES (?, ?, ?)
                        ON CONFLICT(nombre) DO UPDATE SET
                            descripcion = excluded.descripcion,
                            estado = excluded.estado
                    `);
                    for (const c of datos.categorias) {
                        if (!c.nombre) continue;
                        stmtCat.run(c.nombre, c.descripcion || null, c.estado || "ACTIVO");
                        totalCategorias++;
                    }
                }

                if (Array.isArray(datos.ubicaciones)) {
                    const stmtUbi = db.prepare(`
                        INSERT INTO ubicaciones (nombre, descripcion, estado)
                        VALUES (?, ?, ?)
                        ON CONFLICT(nombre) DO UPDATE SET
                            descripcion = excluded.descripcion,
                            estado = excluded.estado
                    `);
                    for (const u of datos.ubicaciones) {
                        if (!u.nombre) continue;
                        stmtUbi.run(u.nombre, u.descripcion || null, u.estado || "ACTIVO");
                        totalUbicaciones++;
                    }
                }

                if (Array.isArray(datos.productos)) {
                    const stmtProd = db.prepare(`
                        INSERT INTO productos (
                            nombre, marca, modelo, serial, descripcion,
                            categoria_id, ubicacion_id, estado, codigo_interno,
                            responsable_nombre, responsable_cargo, responsable_documento,
                            fecha_asignacion, proveedor, fecha_garantia
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        ON CONFLICT(codigo_interno) DO UPDATE SET
                            nombre = excluded.nombre,
                            marca = excluded.marca,
                            modelo = excluded.modelo,
                            descripcion = excluded.descripcion,
                            estado = excluded.estado,
                            responsable_nombre = excluded.responsable_nombre,
                            responsable_cargo = excluded.responsable_cargo,
                            responsable_documento = excluded.responsable_documento,
                            fecha_asignacion = excluded.fecha_asignacion,
                            proveedor = excluded.proveedor,
                            fecha_garantia = excluded.fecha_garantia
                    `);
                    for (const p of datos.productos) {
                        if (!p.nombre || !p.codigo_interno) continue;
                        stmtProd.run(
                            p.nombre,
                            p.marca || null,
                            p.modelo || null,
                            p.serial || null,
                            p.descripcion || null,
                            p.categoria_id || null,
                            p.ubicacion_id || null,
                            p.estado || "Disponible",
                            p.codigo_interno,
                            p.responsable_nombre || null,
                            p.responsable_cargo || null,
                            p.responsable_documento || null,
                            p.fecha_asignacion || null,
                            p.proveedor || null,
                            p.fecha_garantia || null
                        );
                        totalProductos++;
                    }
                }

                if (Array.isArray(datos.productos_agrupables)) {
                    for (const a of datos.productos_agrupables) {
                        if (!a.nombre) continue;
                        const ex = db.prepare("SELECT id FROM productos_agrupables WHERE LOWER(nombre) = LOWER(?)").get(a.nombre);
                        if (ex) {
                            db.prepare(`
                                UPDATE productos_agrupables SET
                                    descripcion = ?, categoria_id = ?, unidad = ?, cantidad = ?, minimo_stock = ?, estado = ?
                                WHERE id = ?
                            `).run(
                                a.descripcion || null,
                                a.categoria_id || null,
                                a.unidad || "UNIDAD",
                                Number(a.cantidad || 0),
                                Number(a.minimo_stock || 0),
                                a.estado || "ACTIVO",
                                ex.id
                            );
                        } else {
                            db.prepare(`
                                INSERT INTO productos_agrupables (nombre, descripcion, categoria_id, unidad, cantidad, minimo_stock, estado)
                                VALUES (?, ?, ?, ?, ?, ?, ?)
                            `).run(
                                a.nombre,
                                a.descripcion || null,
                                a.categoria_id || null,
                                a.unidad || "UNIDAD",
                                Number(a.cantidad || 0),
                                Number(a.minimo_stock || 0),
                                a.estado || "ACTIVO"
                            );
                        }
                        totalAgrupables++;
                    }
                }
            });

            restaurarTodo();

            return res.json({
                ok: true,
                mensaje: `Respaldo restaurado: ${totalProductos} productos, ${totalAgrupables} agrupables, ${totalCategorias} categorías y ${totalUbicaciones} ubicaciones.`
            });
        } catch (error) {
            console.error("Error restaurando respaldo JSON:", error);
            return res.status(500).json({
                ok: false,
                mensaje: "Error al restaurar la copia de seguridad."
            });
        }
    }
);


module.exports = router;