import { LEGACY_SLOTS } from './authorized-people.js';
import { medicationTimesFromText, parseLegacyAmount, splitLegacySurnames } from './normalization.js';

// Catálogo postal en 3FN: el código postal determina el municipio y éste el estado, así que cada dato vive
// en su tabla y la colonia sólo guarda su nombre y su código postal. Si existe la tabla anterior (una fila
// por asentamiento con los nombres repetidos), se renombra, se copia aquí y se borra.
export async function initializePostalCatalogTable(pool) {
    const [oldShape] = await pool.query(`
        SELECT 1 FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'codigos_postales' AND COLUMN_NAME = 'colonia'
    `);
    if (oldShape.length && !(await tableExists(pool, 'codigos_postales_anterior'))) {
        await pool.query('RENAME TABLE codigos_postales TO codigos_postales_anterior');
    }
    await pool.query(`
        CREATE TABLE IF NOT EXISTS estados (
            id SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
            nombre VARCHAR(100) NOT NULL,
            PRIMARY KEY (id),
            UNIQUE KEY estados_nombre_unico (nombre)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
        CREATE TABLE IF NOT EXISTS municipios (
            id INT UNSIGNED NOT NULL AUTO_INCREMENT,
            estado_id SMALLINT UNSIGNED NOT NULL,
            nombre VARCHAR(160) NOT NULL,
            PRIMARY KEY (id),
            UNIQUE KEY municipios_estado_nombre_unico (estado_id, nombre),
            CONSTRAINT municipios_estado_fk FOREIGN KEY (estado_id) REFERENCES estados(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
        CREATE TABLE IF NOT EXISTS codigos_postales (
            codigo_postal CHAR(5) NOT NULL,
            municipio_id INT UNSIGNED NOT NULL,
            PRIMARY KEY (codigo_postal),
            KEY codigos_postales_municipio_idx (municipio_id),
            CONSTRAINT codigos_postales_municipio_fk FOREIGN KEY (municipio_id) REFERENCES municipios(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
        CREATE TABLE IF NOT EXISTS colonias (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            codigo_postal CHAR(5) NOT NULL,
            nombre VARCHAR(160) NOT NULL,
            PRIMARY KEY (id),
            UNIQUE KEY colonias_codigo_nombre_unica (codigo_postal, nombre),
            CONSTRAINT colonias_codigo_postal_fk FOREIGN KEY (codigo_postal) REFERENCES codigos_postales(codigo_postal)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    if (await tableExists(pool, 'codigos_postales_anterior')) {
        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();
            const rows = await copyPostalCatalog(connection, 'codigos_postales_anterior');
            await connection.commit();
            console.log(`Catálogo postal en 3FN: ${rows} colonias copiadas.`);
        } catch (error) {
            await connection.rollback();
            throw error;
        } finally {
            connection.release();
        }
        await pool.query('DROP TABLE codigos_postales_anterior');
    }
}

// Copia una tabla con columnas codigo_postal, colonia, municipio y estado al catálogo (sin borrar nada).
// La usan la migración y la importación del catálogo de Correos de México.
export async function copyPostalCatalog(db, source) {
    await db.query(`INSERT IGNORE INTO estados (nombre) SELECT DISTINCT estado FROM ${source}`);
    await db.query(`
        INSERT IGNORE INTO municipios (estado_id, nombre)
        SELECT DISTINCT e.id, s.municipio FROM ${source} s JOIN estados e ON e.nombre = s.estado
    `);
    await db.query(`
        INSERT IGNORE INTO codigos_postales (codigo_postal, municipio_id)
        SELECT s.codigo_postal, MIN(m.id)
        FROM ${source} s
        JOIN estados e ON e.nombre = s.estado
        JOIN municipios m ON m.estado_id = e.id AND m.nombre = s.municipio
        GROUP BY s.codigo_postal
    `);
    const [colonies] = await db.query(`
        INSERT IGNORE INTO colonias (codigo_postal, nombre)
        SELECT DISTINCT s.codigo_postal, s.colonia FROM ${source} s
        JOIN codigos_postales cp ON cp.codigo_postal = s.codigo_postal
    `);
    return colonies.affectedRows;
}

async function tableExists(db, table) {
    const [rows] = await db.query(
        'SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?', [table]);
    return rows.length > 0;
}

async function tableColumns(db, table) {
    const [rows] = await db.query(`
        SELECT COLUMN_NAME AS nombre, EXTRA AS extra FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?
    `, [table]);
    return new Map(rows.map((row) => [row.nombre, row]));
}

export async function initializeGuarderiaTables(pool) {
    await initializePostalCatalogTable(pool);

    // `apellidos` se calcula de paterno y materno (no se guarda dos veces) y el domicilio apunta a su colonia:
    // el código postal, el municipio y el estado salen del catálogo.
    await pool.query(`
        CREATE TABLE IF NOT EXISTS menores (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            nombre VARCHAR(120) NOT NULL,
            apellido_paterno VARCHAR(100) NOT NULL,
            apellido_materno VARCHAR(100) NULL,
            apellidos VARCHAR(201) GENERATED ALWAYS AS (CONCAT_WS(' ', apellido_paterno, NULLIF(apellido_materno, ''))) VIRTUAL,
            fecha_nacimiento DATE NOT NULL,
            calle VARCHAR(160) NULL,
            numero_exterior VARCHAR(20) NULL,
            numero_interior VARCHAR(20) NULL,
            colonia_id BIGINT UNSIGNED NULL,
            foto_contenido MEDIUMBLOB NULL,
            foto_mime VARCHAR(20) NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            KEY menores_nombre_idx (apellidos, nombre),
            KEY menores_colonia_idx (colonia_id),
            CONSTRAINT menores_colonia_fk FOREIGN KEY (colonia_id) REFERENCES colonias(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // Bases muy anteriores: la calle, los números y la foto se agregan si faltan. Las columnas que ya no
    // cumplen la 3FN (apellidos guardados, domicilio con nombres, ficha de 3 personas) las convierte
    // `normalizeChildrenTable` al final del arranque.
    const existingChildColumns = await tableColumns(pool, 'menores');
    const childDefinitions = {
        calle: 'VARCHAR(160) NULL', numero_exterior: 'VARCHAR(20) NULL', numero_interior: 'VARCHAR(20) NULL',
        foto_contenido: 'MEDIUMBLOB NULL', foto_mime: 'VARCHAR(20) NULL'
    };
    const missingChildColumns = Object.keys(childDefinitions).filter((column) => !existingChildColumns.has(column));
    if (missingChildColumns.length) {
        await pool.query(`ALTER TABLE menores ${missingChildColumns
            .map((column) => `ADD COLUMN ${column} ${childDefinitions[column]}`).join(', ')}`);
    }

    // Calles sugeridas de INEGI: una fila por calle de cada municipio consultado.
    await pool.query(`
        CREATE TABLE IF NOT EXISTS vialidades_municipios (
            cve_ent CHAR(2) NOT NULL,
            cve_mun CHAR(3) NOT NULL,
            consultado_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (cve_ent, cve_mun)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
        CREATE TABLE IF NOT EXISTS vialidades (
            cve_ent CHAR(2) NOT NULL,
            cve_mun CHAR(3) NOT NULL,
            -- Binaria: INEGI registra calles que sólo difieren en acentos o mayúsculas y se conservan todas.
            nombre VARCHAR(255) COLLATE utf8mb4_bin NOT NULL,
            PRIMARY KEY (cve_ent, cve_mun, nombre),
            CONSTRAINT vialidades_municipio_fk FOREIGN KEY (cve_ent, cve_mun)
                REFERENCES vialidades_municipios(cve_ent, cve_mun) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS pendientes_menor (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            menor_id BIGINT UNSIGNED NOT NULL,
            descripcion VARCHAR(255) NOT NULL,
            bloqueante BOOLEAN NOT NULL DEFAULT FALSE,
            resuelto BOOLEAN NOT NULL DEFAULT FALSE,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            resolved_at TIMESTAMP NULL,
            PRIMARY KEY (id),
            KEY pendientes_menor_activos_idx (menor_id, resuelto, bloqueante),
            CONSTRAINT pendientes_menor_fk FOREIGN KEY (menor_id) REFERENCES menores(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS recepciones (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            menor_id BIGINT UNSIGNED NOT NULL,
            fecha_operativa DATE NOT NULL,
            hora_operativa TIME NOT NULL,
            estado ENUM('aceptado', 'rechazado') NOT NULL,
            portador_nombre VARCHAR(160) NOT NULL,
            portador_relacion VARCHAR(100) NOT NULL,
            gafete_invitado VARCHAR(40) NULL,
            lesion BOOLEAN NOT NULL DEFAULT FALSE,
            lesion_descripcion TEXT NULL,
            lesion_origen TEXT NULL,
            enfermo BOOLEAN NOT NULL DEFAULT FALSE,
            receta_presentada BOOLEAN NOT NULL DEFAULT FALSE,
            medico_nombre VARCHAR(160) NULL,
            medico_cedula VARCHAR(80) NULL,
            fecha_revision DATE NULL,
            receta_vigente_hasta DATE NULL,
            autoriza_convivencia BOOLEAN NOT NULL DEFAULT FALSE,
            tratamiento TEXT NULL,
            medicamento_nombre VARCHAR(160) NULL,
            medicamento_via ENUM('ORAL', 'TÓPICA') NULL,
            medicamento_dosis_cantidad DECIMAL(10,3) NULL,
            medicamento_dosis_unidad VARCHAR(20) NULL,
            medicamento_dosis VARCHAR(100) GENERATED ALWAYS AS (${DOSE_SQL}) VIRTUAL,
            medicamento_cantidad_numero DECIMAL(10,3) NULL,
            medicamento_presentacion VARCHAR(30) NULL,
            medicamento_cantidad VARCHAR(100) GENERATED ALWAYS AS (${AMOUNT_SQL}) VIRTUAL,
            medicamento_inicio DATE NULL,
            medicamento_fin DATE NULL,
            medicamento_entregado BOOLEAN NOT NULL DEFAULT FALSE,
            dosificador_entregado BOOLEAN NOT NULL DEFAULT FALSE,
            restriccion_alimenticia TEXT NULL,
            restriccion_inicio DATE NULL,
            restriccion_fin DATE NULL,
            llegada_tardia BOOLEAN NOT NULL DEFAULT FALSE,
            motivo_atraso VARCHAR(500) NULL,
            registrado_por INT UNSIGNED NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            KEY recepciones_menor_fecha_idx (menor_id, fecha_operativa, estado),
            CONSTRAINT recepciones_menor_fk FOREIGN KEY (menor_id) REFERENCES menores(id) ON DELETE CASCADE,
            CONSTRAINT recepciones_usuario_fk FOREIGN KEY (registrado_por) REFERENCES usuarios(id) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    const [columns] = await pool.execute(`
        SELECT 1 FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'recepciones'
          AND COLUMN_NAME = 'receta_presentada'
    `);
    if (columns.length === 0) {
        await pool.query(`
            ALTER TABLE recepciones
            ADD COLUMN receta_presentada BOOLEAN NOT NULL DEFAULT FALSE AFTER enfermo
        `);
    }
    const [receptionColumns] = await pool.execute(`
        SELECT COLUMN_NAME FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'recepciones'
    `);
    const existingReceptionColumns = new Set(receptionColumns.map((row) => row.COLUMN_NAME));
    const receptionDefinitions = {
        medicamento_via: "ENUM('ORAL', 'TÓPICA') NULL",
        medicamento_dosis_cantidad: 'DECIMAL(10,3) NULL',
        medicamento_dosis_unidad: 'VARCHAR(20) NULL',
        medicamento_cantidad_numero: 'DECIMAL(10,3) NULL',
        medicamento_presentacion: 'VARCHAR(30) NULL',
        llegada_tardia: 'BOOLEAN NOT NULL DEFAULT FALSE',
        motivo_atraso: 'VARCHAR(500) NULL'
    };
    const missingReceptionColumns = Object.keys(receptionDefinitions)
        .filter((column) => !existingReceptionColumns.has(column));
    if (missingReceptionColumns.length) {
        await pool.query(`ALTER TABLE recepciones ${missingReceptionColumns
            .map((column) => `ADD COLUMN ${column} ${receptionDefinitions[column]}`).join(', ')}`);
    }

    // Una recepción puede tener varios motivos de rechazo y varias horas de medicamento: una fila por valor.
    await pool.query(`
        CREATE TABLE IF NOT EXISTS recepcion_motivos (
            recepcion_id BIGINT UNSIGNED NOT NULL,
            orden TINYINT UNSIGNED NOT NULL,
            motivo VARCHAR(1000) NOT NULL,
            PRIMARY KEY (recepcion_id, orden),
            CONSTRAINT recepcion_motivos_fk FOREIGN KEY (recepcion_id) REFERENCES recepciones(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
        CREATE TABLE IF NOT EXISTS recepcion_medicamento_horarios (
            recepcion_id BIGINT UNSIGNED NOT NULL,
            hora TIME NOT NULL,
            PRIMARY KEY (recepcion_id, hora),
            CONSTRAINT recepcion_horarios_fk FOREIGN KEY (recepcion_id) REFERENCES recepciones(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS recepcion_recetas_pdf (
            recepcion_id BIGINT UNSIGNED NOT NULL,
            contenido MEDIUMBLOB NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (recepcion_id),
            CONSTRAINT recepcion_recetas_pdf_fk FOREIGN KEY (recepcion_id)
                REFERENCES recepciones(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS recepcion_lesiones_archivos (
            recepcion_id BIGINT UNSIGNED NOT NULL,
            contenido MEDIUMBLOB NOT NULL,
            mime VARCHAR(20) NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (recepcion_id),
            CONSTRAINT recepcion_lesiones_archivos_fk FOREIGN KEY (recepcion_id)
                REFERENCES recepciones(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS salas (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            nombre VARCHAR(100) NOT NULL,
            cupo SMALLINT UNSIGNED NOT NULL,
            activa BOOLEAN NOT NULL DEFAULT TRUE,
            creada_por INT UNSIGNED NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            UNIQUE KEY salas_nombre_unico (nombre),
            CONSTRAINT salas_creada_por_fk FOREIGN KEY (creada_por)
                REFERENCES usuarios(id) ON DELETE SET NULL,
            CONSTRAINT salas_cupo_valido CHECK (cupo BETWEEN 1 AND 999)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS grupos (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            nombre VARCHAR(100) NOT NULL,
            banda_edad ENUM('BEBES', 'UNO_DOS', 'DOS_TRES', 'TRES_CUATRO') NOT NULL,
            sala_id BIGINT UNSIGNED NOT NULL,
            responsable_id INT UNSIGNED NULL,
            activo BOOLEAN NOT NULL DEFAULT TRUE,
            creado_por INT UNSIGNED NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            KEY grupos_sala_activo_idx (sala_id, activo),
            KEY grupos_responsable_idx (responsable_id, activo),
            CONSTRAINT grupos_sala_fk FOREIGN KEY (sala_id) REFERENCES salas(id),
            CONSTRAINT grupos_responsable_fk FOREIGN KEY (responsable_id)
                REFERENCES usuarios(id) ON DELETE SET NULL,
            CONSTRAINT grupos_creado_por_fk FOREIGN KEY (creado_por)
                REFERENCES usuarios(id) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS inscripciones_grupo (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            menor_id BIGINT UNSIGNED NOT NULL,
            grupo_id BIGINT UNSIGNED NOT NULL,
            inicio_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            fin_at DATETIME NULL,
            motivo_fin VARCHAR(255) NULL,
            asignado_por INT UNSIGNED NULL,
            menor_activo_id BIGINT UNSIGNED GENERATED ALWAYS AS
                (CASE WHEN fin_at IS NULL THEN menor_id ELSE NULL END) STORED,
            PRIMARY KEY (id),
            UNIQUE KEY inscripciones_menor_activo_unico (menor_activo_id),
            KEY inscripciones_grupo_activas_idx (grupo_id, fin_at),
            KEY inscripciones_menor_historial_idx (menor_id, inicio_at),
            CONSTRAINT inscripciones_menor_fk FOREIGN KEY (menor_id) REFERENCES menores(id),
            CONSTRAINT inscripciones_grupo_fk FOREIGN KEY (grupo_id) REFERENCES grupos(id),
            CONSTRAINT inscripciones_usuario_fk FOREIGN KEY (asignado_por)
                REFERENCES usuarios(id) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS cambios_responsable_grupo (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            grupo_id BIGINT UNSIGNED NOT NULL,
            responsable_anterior_id INT UNSIGNED NULL,
            responsable_nuevo_id INT UNSIGNED NULL,
            cambiado_por INT UNSIGNED NULL,
            changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            KEY cambios_responsable_grupo_idx (grupo_id, changed_at),
            CONSTRAINT cambios_responsable_grupo_fk FOREIGN KEY (grupo_id) REFERENCES grupos(id),
            CONSTRAINT cambios_responsable_anterior_fk FOREIGN KEY (responsable_anterior_id)
                REFERENCES usuarios(id) ON DELETE SET NULL,
            CONSTRAINT cambios_responsable_nuevo_fk FOREIGN KEY (responsable_nuevo_id)
                REFERENCES usuarios(id) ON DELETE SET NULL,
            CONSTRAINT cambios_responsable_admin_fk FOREIGN KEY (cambiado_por)
                REFERENCES usuarios(id) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS jornada_registros (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            grupo_id BIGINT UNSIGNED NOT NULL,
            menor_id BIGINT UNSIGNED NOT NULL,
            tipo ENUM('actividad', 'incidente', 'sintoma') NOT NULL,
            ocurrido_at DATETIME NOT NULL,
            descripcion TEXT NOT NULL,
            accion_tomada TEXT NULL,
            enfermeria_informada BOOLEAN NULL,
            registro_grupal BOOLEAN NOT NULL DEFAULT FALSE,
            registrado_por INT UNSIGNED NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            KEY jornada_grupo_fecha_idx (grupo_id, ocurrido_at),
            KEY jornada_menor_fecha_idx (menor_id, ocurrido_at),
            CONSTRAINT jornada_grupo_fk FOREIGN KEY (grupo_id) REFERENCES grupos(id),
            CONSTRAINT jornada_menor_fk FOREIGN KEY (menor_id) REFERENCES menores(id),
            CONSTRAINT jornada_usuario_fk FOREIGN KEY (registrado_por)
                REFERENCES usuarios(id) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    const [journalColumns] = await pool.execute(`
        SELECT COLUMN_NAME, COLUMN_TYPE FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'jornada_registros'
    `);
    if (!journalColumns.some((row) => row.COLUMN_NAME === 'accion_tomada')) {
        await pool.query('ALTER TABLE jornada_registros ADD COLUMN accion_tomada TEXT NULL AFTER descripcion');
    }
    if (!journalColumns.some((row) => row.COLUMN_NAME === 'enfermeria_informada')) {
        await pool.query('ALTER TABLE jornada_registros ADD COLUMN enfermeria_informada BOOLEAN NULL AFTER accion_tomada');
    }
    if (!journalColumns.some((row) => row.COLUMN_NAME === 'registro_grupal')) {
        await pool.query(`
            ALTER TABLE jornada_registros
            ADD COLUMN registro_grupal BOOLEAN NOT NULL DEFAULT FALSE AFTER enfermeria_informada
        `);
    }
    const journalType = journalColumns.find((row) => row.COLUMN_NAME === 'tipo')?.COLUMN_TYPE || '';
    if (!journalType.includes("'sintoma'")) {
        await pool.query(`
            ALTER TABLE jornada_registros
            MODIFY COLUMN tipo ENUM('actividad', 'incidente', 'sintoma') NOT NULL
        `);
    }

    await pool.query(`
        CREATE TABLE IF NOT EXISTS jornada_evidencias (
            registro_id BIGINT UNSIGNED NOT NULL,
            contenido MEDIUMBLOB NOT NULL,
            mime VARCHAR(20) NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (registro_id),
            CONSTRAINT jornada_evidencias_fk FOREIGN KEY (registro_id)
                REFERENCES jornada_registros(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS materiales_menor (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            menor_id BIGINT UNSIGNED NOT NULL,
            tipo ENUM('panales', 'leche') NOT NULL,
            dias_restantes SMALLINT UNSIGNED NOT NULL DEFAULT 0,
            activo BOOLEAN NOT NULL DEFAULT TRUE,
            actualizado_por INT UNSIGNED NULL,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            UNIQUE KEY materiales_menor_tipo_unico (menor_id, tipo),
            KEY materiales_menor_alerta_idx (activo, dias_restantes),
            CONSTRAINT materiales_menor_fk FOREIGN KEY (menor_id) REFERENCES menores(id) ON DELETE CASCADE,
            CONSTRAINT materiales_menor_usuario_fk FOREIGN KEY (actualizado_por)
                REFERENCES usuarios(id) ON DELETE SET NULL,
            CONSTRAINT materiales_menor_dias_validos CHECK (dias_restantes BETWEEN 0 AND 365)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS administraciones_medicamento (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            recepcion_id BIGINT UNSIGNED NOT NULL,
            grupo_id BIGINT UNSIGNED NOT NULL,
            menor_id BIGINT UNSIGNED NOT NULL,
            horario_programado TIME NOT NULL,
            administrado BOOLEAN NOT NULL,
            hora_administracion DATETIME NOT NULL,
            observacion TEXT NOT NULL,
            registrado_por INT UNSIGNED NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            UNIQUE KEY medicamento_dosis_unica (recepcion_id, horario_programado),
            KEY medicamento_grupo_fecha_idx (grupo_id, hora_administracion),
            CONSTRAINT medicamento_admin_recepcion_fk FOREIGN KEY (recepcion_id)
                REFERENCES recepciones(id) ON DELETE CASCADE,
            CONSTRAINT medicamento_admin_grupo_fk FOREIGN KEY (grupo_id) REFERENCES grupos(id),
            CONSTRAINT medicamento_admin_menor_fk FOREIGN KEY (menor_id) REFERENCES menores(id),
            CONSTRAINT medicamento_admin_usuario_fk FOREIGN KEY (registrado_por)
                REFERENCES usuarios(id) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // Sprint 5 · HU 19: dieta especial autorizada por administración con indicación médica y evidencia.
    // Sin fecha de fin es permanente (gluten, lactosa, diabetes); sólo la autorización vigente es instrucción activa.
    await pool.query(`
        CREATE TABLE IF NOT EXISTS dietas_especiales (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            menor_id BIGINT UNSIGNED NOT NULL,
            categoria ENUM('alimento', 'condicion') NOT NULL,
            restriccion VARCHAR(160) NOT NULL,
            indicacion TEXT NOT NULL,
            medico_nombre VARCHAR(160) NOT NULL,
            medico_cedula VARCHAR(80) NOT NULL,
            fecha_inicio DATE NOT NULL,
            fecha_fin DATE NULL,
            autorizada_por INT UNSIGNED NULL,
            autorizada_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            revocada_at DATETIME NULL,
            revocada_por INT UNSIGNED NULL,
            motivo_revocacion VARCHAR(255) NULL,
            PRIMARY KEY (id),
            KEY dietas_menor_idx (menor_id, revocada_at),
            CONSTRAINT dietas_menor_fk FOREIGN KEY (menor_id) REFERENCES menores(id) ON DELETE CASCADE,
            CONSTRAINT dietas_autorizada_fk FOREIGN KEY (autorizada_por)
                REFERENCES usuarios(id) ON DELETE SET NULL,
            CONSTRAINT dietas_revocada_fk FOREIGN KEY (revocada_por)
                REFERENCES usuarios(id) ON DELETE SET NULL,
            CONSTRAINT dietas_periodo_valido CHECK (fecha_fin IS NULL OR fecha_fin >= fecha_inicio)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS dietas_evidencias (
            dieta_id BIGINT UNSIGNED NOT NULL,
            contenido MEDIUMBLOB NOT NULL,
            mime VARCHAR(20) NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (dieta_id),
            CONSTRAINT dietas_evidencias_fk FOREIGN KEY (dieta_id)
                REFERENCES dietas_especiales(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // HU 20: bitácora de alimentación por menor presente; el lugar distingue cunero (0 a 1 año) y comedor.
    await pool.query(`
        CREATE TABLE IF NOT EXISTS alimentacion_registros (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            grupo_id BIGINT UNSIGNED NOT NULL,
            menor_id BIGINT UNSIGNED NOT NULL,
            ocurrido_at DATETIME NOT NULL,
            tipo ENUM('desayuno', 'colacion', 'comida', 'toma') NOT NULL,
            alimento VARCHAR(160) NOT NULL,
            consumo ENUM('nada', 'poco', 'mitad', 'casi_todo', 'todo') NOT NULL,
            cantidad_ml SMALLINT UNSIGNED NULL,
            pidio_mas BOOLEAN NOT NULL DEFAULT FALSE,
            lugar ENUM('cunero', 'comedor') NOT NULL,
            observacion VARCHAR(500) NULL,
            registrado_por INT UNSIGNED NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            KEY alimentacion_grupo_fecha_idx (grupo_id, ocurrido_at),
            KEY alimentacion_menor_fecha_idx (menor_id, ocurrido_at),
            CONSTRAINT alimentacion_grupo_fk FOREIGN KEY (grupo_id) REFERENCES grupos(id),
            CONSTRAINT alimentacion_menor_fk FOREIGN KEY (menor_id) REFERENCES menores(id),
            CONSTRAINT alimentacion_usuario_fk FOREIGN KEY (registrado_por)
                REFERENCES usuarios(id) ON DELETE SET NULL,
            CONSTRAINT alimentacion_ml_valido CHECK (cantidad_ml IS NULL OR cantidad_ml BETWEEN 1 AND 500)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // HU 21: atención de enfermería. Sólo medicamento oral o tópico; la decisión es regresar al grupo
    // o avisar a la familia para que lo recoja. Un reporte de la jornada se atiende una sola vez.
    await pool.query(`
        CREATE TABLE IF NOT EXISTS enfermeria_atenciones (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            menor_id BIGINT UNSIGNED NOT NULL,
            grupo_id BIGINT UNSIGNED NULL,
            jornada_registro_id BIGINT UNSIGNED NULL,
            atendido_at DATETIME NOT NULL,
            motivo_tipo ENUM('sintoma', 'lesion', 'otro') NOT NULL,
            motivo TEXT NOT NULL,
            atencion TEXT NOT NULL,
            medicamento_nombre VARCHAR(160) NULL,
            medicamento_via ENUM('ORAL', 'TÓPICA') NULL,
            medicamento_dosis VARCHAR(100) NULL,
            decision ENUM('regresa_grupo', 'familia_recoge') NOT NULL,
            familiar_avisado VARCHAR(160) NULL,
            aviso_hora TIME NULL,
            registrado_por INT UNSIGNED NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            UNIQUE KEY enfermeria_reporte_unico (jornada_registro_id),
            KEY enfermeria_menor_fecha_idx (menor_id, atendido_at),
            KEY enfermeria_fecha_idx (atendido_at),
            CONSTRAINT enfermeria_menor_fk FOREIGN KEY (menor_id) REFERENCES menores(id),
            CONSTRAINT enfermeria_grupo_fk FOREIGN KEY (grupo_id) REFERENCES grupos(id) ON DELETE SET NULL,
            CONSTRAINT enfermeria_reporte_fk FOREIGN KEY (jornada_registro_id)
                REFERENCES jornada_registros(id) ON DELETE SET NULL,
            CONSTRAINT enfermeria_usuario_fk FOREIGN KEY (registrado_por)
                REFERENCES usuarios(id) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS enfermeria_evidencias (
            atencion_id BIGINT UNSIGNED NOT NULL,
            contenido MEDIUMBLOB NOT NULL,
            mime VARCHAR(20) NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (atencion_id),
            CONSTRAINT enfermeria_evidencias_fk FOREIGN KEY (atencion_id)
                REFERENCES enfermeria_atenciones(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // HU 22: peso y talla, al menos una vez por mes calendario y en cada visita salvo medición reciente.
    await pool.query(`
        CREATE TABLE IF NOT EXISTS mediciones_crecimiento (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            menor_id BIGINT UNSIGNED NOT NULL,
            medido_at DATETIME NOT NULL,
            peso_kg DECIMAL(5,2) NOT NULL,
            talla_cm DECIMAL(5,1) NOT NULL,
            atencion_id BIGINT UNSIGNED NULL,
            registrado_por INT UNSIGNED NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            KEY mediciones_menor_fecha_idx (menor_id, medido_at),
            CONSTRAINT mediciones_menor_fk FOREIGN KEY (menor_id) REFERENCES menores(id) ON DELETE CASCADE,
            CONSTRAINT mediciones_atencion_fk FOREIGN KEY (atencion_id)
                REFERENCES enfermeria_atenciones(id) ON DELETE SET NULL,
            CONSTRAINT mediciones_usuario_fk FOREIGN KEY (registrado_por)
                REFERENCES usuarios(id) ON DELETE SET NULL,
            CONSTRAINT mediciones_peso_valido CHECK (peso_kg BETWEEN 1 AND 40),
            CONSTRAINT mediciones_talla_valida CHECK (talla_cm BETWEEN 40 AND 130)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await initializeAuthorizedPeopleTables(pool);
    await normalizeAuthorizedNames(pool);
    await migrateAuthorizedPeople(pool);
    await initializeDeliveryTables(pool);
    await initializeContinuityTables(pool);
    await initializeEfficiencyStructures(pool);
    await initializeEnrollmentDocuments(pool);
    await initializeScheduledWithdrawals(pool);
    await initializeSickLeaveAndBelongings(pool);
    await normalizeChildrenTable(pool);
    await normalizeListColumns(pool);
}

// Bajas programadas con aviso previo (expulsión con 15 días). Tabla nueva; no modifica datos existentes.
// Reposo por enfermedad (avisos de inasistencia, justificante y citas por faltas sin aviso) y pertenencias
// semanales. Tablas nuevas; no modifican datos existentes.
async function initializeSickLeaveAndBelongings(pool) {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS reposos_enfermedad (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            menor_id BIGINT UNSIGNED NOT NULL,
            atencion_id BIGINT UNSIGNED NULL,
            inicio DATE NOT NULL,
            fin DATE NULL,
            cierre ENUM('alta', 'baja') NULL,
            alta_recepcion_id BIGINT UNSIGNED NULL,
            justificante_contenido MEDIUMBLOB NULL,
            justificante_mime VARCHAR(40) NULL,
            registrado_por INT UNSIGNED NULL,
            cerrado_por INT UNSIGNED NULL,
            cerrado_at DATETIME NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            UNIQUE KEY reposos_atencion_unica (atencion_id),
            KEY reposos_menor_idx (menor_id, fin),
            KEY reposos_fin_idx (fin),
            CONSTRAINT reposos_menor_fk FOREIGN KEY (menor_id) REFERENCES menores(id) ON DELETE CASCADE,
            CONSTRAINT reposos_atencion_fk FOREIGN KEY (atencion_id) REFERENCES enfermeria_atenciones(id) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
        CREATE TABLE IF NOT EXISTS avisos_inasistencia (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            reposo_id BIGINT UNSIGNED NOT NULL,
            menor_id BIGINT UNSIGNED NOT NULL,
            persona_lugar VARCHAR(20) NOT NULL,
            persona_nombre VARCHAR(160) NOT NULL,
            persona_relacion VARCHAR(100) NULL,
            medio VARCHAR(20) NOT NULL,
            desde DATE NOT NULL,
            hasta DATE NOT NULL,
            observacion VARCHAR(500) NULL,
            registrado_por INT UNSIGNED NULL,
            registrado_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            KEY avisos_inasistencia_reposo_idx (reposo_id, desde, hasta),
            KEY avisos_inasistencia_menor_idx (menor_id),
            CONSTRAINT avisos_inasistencia_reposo_fk FOREIGN KEY (reposo_id) REFERENCES reposos_enfermedad(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
        CREATE TABLE IF NOT EXISTS citas_faltas (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            menor_id BIGINT UNSIGNED NOT NULL,
            ciclo VARCHAR(9) NOT NULL,
            faltas INT UNSIGNED NOT NULL,
            fecha DATE NOT NULL,
            con_quien VARCHAR(160) NOT NULL,
            acuerdo VARCHAR(1000) NOT NULL,
            registrada_por INT UNSIGNED NULL,
            registrada_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            KEY citas_faltas_menor_idx (menor_id, ciclo),
            CONSTRAINT citas_faltas_menor_fk FOREIGN KEY (menor_id) REFERENCES menores(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
        CREATE TABLE IF NOT EXISTS pertenencias_semana (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            menor_id BIGINT UNSIGNED NOT NULL,
            semana DATE NOT NULL,
            recepcion_id BIGINT UNSIGNED NULL,
            otro VARCHAR(200) NULL,
            traido_por VARCHAR(160) NOT NULL,
            traido_relacion VARCHAR(100) NULL,
            recibido_por INT UNSIGNED NULL,
            recibido_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            devuelto_at DATETIME NULL,
            devuelto_a VARCHAR(160) NULL,
            devuelto_relacion VARCHAR(100) NULL,
            devuelto_por INT UNSIGNED NULL,
            devuelto_en ENUM('semana', 'baja') NULL,
            devolucion_observacion VARCHAR(500) NULL,
            PRIMARY KEY (id),
            UNIQUE KEY pertenencias_menor_semana (menor_id, semana),
            KEY pertenencias_semana_idx (semana),
            KEY pertenencias_pendientes_idx (devuelto_at, menor_id),
            CONSTRAINT pertenencias_menor_fk FOREIGN KEY (menor_id) REFERENCES menores(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    // Un artículo por fila: cobija, sábana y ropa de cambio.
    await pool.query(`
        CREATE TABLE IF NOT EXISTS pertenencias_articulos (
            pertenencia_id BIGINT UNSIGNED NOT NULL,
            articulo ENUM('cobija', 'sabana', 'ropa_cambio') NOT NULL,
            PRIMARY KEY (pertenencia_id, articulo),
            CONSTRAINT pertenencias_articulos_fk FOREIGN KEY (pertenencia_id)
                REFERENCES pertenencias_semana(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
}

async function initializeScheduledWithdrawals(pool) {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS bajas_programadas (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            menor_id BIGINT UNSIGNED NOT NULL,
            fecha_efectiva DATE NOT NULL,
            motivo VARCHAR(20) NOT NULL,
            detalle VARCHAR(1000) NULL,
            grupo_id BIGINT UNSIGNED NULL,
            registrada_por INT UNSIGNED NULL,
            registrada_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            cancelada_at DATETIME NULL,
            cancelada_por INT UNSIGNED NULL,
            motivo_cancelacion VARCHAR(255) NULL,
            baja_id BIGINT UNSIGNED NULL,
            PRIMARY KEY (id),
            KEY bajas_programadas_menor_idx (menor_id, cancelada_at, baja_id),
            KEY bajas_programadas_fecha_idx (fecha_efectiva),
            CONSTRAINT bajas_programadas_menor_fk FOREIGN KEY (menor_id) REFERENCES menores(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
}

// Documentos de inscripción del menor: un archivo vigente por tipo. Tabla nueva; no modifica datos existentes.
async function initializeEnrollmentDocuments(pool) {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS documentos_menor (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            menor_id BIGINT UNSIGNED NOT NULL,
            tipo VARCHAR(40) NOT NULL,
            contenido MEDIUMBLOB NOT NULL,
            mime VARCHAR(40) NOT NULL,
            entregado_el DATE NOT NULL,
            registrado_por INT UNSIGNED NULL,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            UNIQUE KEY documentos_menor_tipo_unico (menor_id, tipo),
            CONSTRAINT documentos_menor_fk FOREIGN KEY (menor_id) REFERENCES menores(id) ON DELETE CASCADE,
            CONSTRAINT documentos_usuario_fk FOREIGN KEY (registrado_por) REFERENCES usuarios(id) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
}

// Eficiencia: tabla de sesiones e índices para las consultas del día. Sólo agrega estructuras; no modifica datos.
async function initializeEfficiencyStructures(pool) {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS sesiones (
            sid VARCHAR(128) NOT NULL,
            expira BIGINT UNSIGNED NOT NULL,
            datos MEDIUMTEXT NOT NULL,
            PRIMARY KEY (sid),
            KEY sesiones_expira_idx (expira)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin
    `);

    // Las consultas del día filtran por fecha sin menor (resumen, inicio, salida) o con DATE(columna) = ?.
    // Los índices funcionales sobre DATE() permiten usar índice sin reescribir esas consultas.
    const indexes = [
        ['recepciones', 'recepciones_fecha_estado_idx', '(fecha_operativa, estado)'],
        ['enfermeria_atenciones', 'enfermeria_dia_idx', '((DATE(atendido_at)))'],
        ['jornada_registros', 'jornada_dia_idx', '((DATE(ocurrido_at)))'],
        ['alimentacion_registros', 'alimentacion_dia_idx', '((DATE(ocurrido_at)))'],
        ['administraciones_medicamento', 'medicamento_dia_idx', '((DATE(hora_administracion)))']
    ];
    for (const [table, name, definition] of indexes) {
        const [rows] = await pool.execute(`
            SELECT 1 FROM information_schema.STATISTICS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1
        `, [table, name]);
        if (!rows.length) await pool.query(`ALTER TABLE ${table} ADD INDEX ${name} ${definition}`);
    }
}

// Migraciones de datos que deben correr una sola vez, aunque la aplicación se reinicie.
async function initializeMigrationsTable(pool) {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS schema_migraciones (
            nombre VARCHAR(80) NOT NULL,
            aplicada_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            detalle VARCHAR(255) NULL,
            PRIMARY KEY (nombre)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
}

// Preparación del Sprint 6: 5 personas autorizadas para recoger (2 tutores y 3 ayudantes), una fila por
// persona. Una sola fila vigente por lugar; quitar o reemplazar a alguien lo da de baja sin borrarlo.
async function initializeAuthorizedPeopleTables(pool) {
    await initializeMigrationsTable(pool);
    await pool.query(`
        CREATE TABLE IF NOT EXISTS autorizados_menor (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            menor_id BIGINT UNSIGNED NOT NULL,
            lugar ENUM('tutor1', 'tutor2', 'ayudante1', 'ayudante2', 'ayudante3') NOT NULL,
            nombre VARCHAR(60) NULL,
            apellido_paterno VARCHAR(48) NULL,
            apellido_materno VARCHAR(48) NULL,
            -- Sólo personas anteriores sin nombre separado; las demás lo dejan vacío.
            nombre_anterior VARCHAR(160) NULL,
            nombre_completo VARCHAR(160) GENERATED ALWAYS AS (${FULL_NAME_SQL}) VIRTUAL,
            relacion VARCHAR(100) NULL,
            telefono VARCHAR(30) NULL,
            alta_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            registrado_por INT UNSIGNED NULL,
            baja_at DATETIME NULL,
            baja_motivo VARCHAR(255) NULL,
            baja_por INT UNSIGNED NULL,
            origen VARCHAR(10) NULL,
            lugar_activo VARCHAR(10) GENERATED ALWAYS AS
                (CASE WHEN baja_at IS NULL THEN CAST(lugar AS CHAR(10)) ELSE NULL END) STORED,
            PRIMARY KEY (id),
            UNIQUE KEY autorizados_lugar_activo_unico (menor_id, lugar_activo),
            KEY autorizados_menor_idx (menor_id, baja_at),
            CONSTRAINT autorizados_menor_fk FOREIGN KEY (menor_id) REFERENCES menores(id) ON DELETE CASCADE,
            CONSTRAINT autorizados_registrado_fk FOREIGN KEY (registrado_por)
                REFERENCES usuarios(id) ON DELETE SET NULL,
            CONSTRAINT autorizados_baja_fk FOREIGN KEY (baja_por)
                REFERENCES usuarios(id) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS autorizados_identificaciones (
            autorizado_id BIGINT UNSIGNED NOT NULL,
            contenido MEDIUMBLOB NOT NULL,
            registrado_por INT UNSIGNED NULL,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (autorizado_id),
            CONSTRAINT autorizados_identificaciones_fk FOREIGN KEY (autorizado_id)
                REFERENCES autorizados_menor(id) ON DELETE CASCADE,
            CONSTRAINT autorizados_identificaciones_usuario_fk FOREIGN KEY (registrado_por)
                REFERENCES usuarios(id) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
}

// Copia, una sola vez y en una transacción, a mamá, papá y tercer familiar de cada ficha a tutor 1,
// tutor 2 y ayudante 1, incluidos los nombres anteriores sin apellidos separados, y sus identificaciones.
// La marca en `schema_migraciones` se inserta en la misma transacción: si algo falla no queda aplicada.
// Sólo aplica a bases que todavía tienen esas columnas; `normalizeChildrenTable` las quita después.
export async function migrateAuthorizedPeople(pool) {
    if (!(await tableColumns(pool, 'menores')).has('madre_autorizada')) return { applied: false };
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const [marker] = await connection.execute(
            "INSERT IGNORE INTO schema_migraciones (nombre) VALUES ('autorizados_5_personas')"
        );
        if (!marker.affectedRows) {
            await connection.rollback();
            return { applied: false };
        }
        let people = 0;
        for (const { legacy, slot, displayColumn, relation, relationColumn } of LEGACY_SLOTS) {
            const [inserted] = await connection.query(`
                INSERT INTO autorizados_menor (menor_id, lugar, nombre, apellido_paterno, apellido_materno,
                    nombre_anterior, relacion, telefono, alta_at, origen)
                SELECT m.id, ?, m.${legacy}_nombre, m.${legacy}_apellido_paterno, m.${legacy}_apellido_materno,
                       CASE WHEN NULLIF(TRIM(m.${legacy}_nombre), '') IS NULL THEN TRIM(m.${displayColumn}) END, ${relationColumn ? `m.${relationColumn}` : '?'}, m.${legacy}_telefono,
                       m.created_at, ?
                FROM menores m
                WHERE m.${displayColumn} IS NOT NULL AND TRIM(m.${displayColumn}) <> ''
                  AND NOT EXISTS (SELECT 1 FROM autorizados_menor a
                                  WHERE a.menor_id = m.id AND a.lugar = ? AND a.baja_at IS NULL)
            `, relationColumn ? [slot, legacy, slot] : [slot, relation, legacy, slot]);
            people += inserted.affectedRows;
        }
        const [documents] = await connection.query(`
            INSERT INTO autorizados_identificaciones (autorizado_id, contenido, registrado_por, updated_at)
            SELECT a.id, i.contenido, i.registrado_por, i.updated_at
            FROM identificaciones_autorizados i
            JOIN autorizados_menor a ON a.menor_id = i.menor_id AND a.origen = i.persona AND a.baja_at IS NULL
        `);
        const detail = `${people} personas y ${documents.affectedRows} identificaciones copiadas`;
        await connection.execute(
            "UPDATE schema_migraciones SET detalle = ? WHERE nombre = 'autorizados_5_personas'", [detail]
        );
        await connection.commit();
        console.log(`Migración de autorizados aplicada: ${detail}.`);
        return { applied: true, people, documents: documents.affectedRows };
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
}

// Sprint 6 · entrega del menor (HU 23 a HU 28).
async function initializeDeliveryTables(pool) {
    // HU 24: restricción documentada para una persona autorizada (por ejemplo, una orden judicial).
    await pool.query(`
        CREATE TABLE IF NOT EXISTS restricciones_autorizado (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            menor_id BIGINT UNSIGNED NOT NULL,
            autorizado_id BIGINT UNSIGNED NOT NULL,
            motivo VARCHAR(1000) NOT NULL,
            documento VARCHAR(160) NOT NULL,
            fecha_inicio DATE NOT NULL,
            fecha_fin DATE NULL,
            registrada_por INT UNSIGNED NULL,
            registrada_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            revocada_at DATETIME NULL,
            revocada_por INT UNSIGNED NULL,
            motivo_revocacion VARCHAR(255) NULL,
            PRIMARY KEY (id),
            KEY restricciones_menor_idx (menor_id, revocada_at),
            KEY restricciones_autorizado_idx (autorizado_id),
            CONSTRAINT restricciones_menor_fk FOREIGN KEY (menor_id) REFERENCES menores(id) ON DELETE CASCADE,
            CONSTRAINT restricciones_autorizado_fk FOREIGN KEY (autorizado_id)
                REFERENCES autorizados_menor(id) ON DELETE CASCADE,
            CONSTRAINT restricciones_registrada_fk FOREIGN KEY (registrada_por)
                REFERENCES usuarios(id) ON DELETE SET NULL,
            CONSTRAINT restricciones_revocada_fk FOREIGN KEY (revocada_por)
                REFERENCES usuarios(id) ON DELETE SET NULL,
            CONSTRAINT restricciones_periodo_valido CHECK (fecha_fin IS NULL OR fecha_fin >= fecha_inicio)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS restricciones_documentos (
            restriccion_id BIGINT UNSIGNED NOT NULL,
            contenido MEDIUMBLOB NOT NULL,
            mime VARCHAR(20) NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (restriccion_id),
            CONSTRAINT restricciones_documentos_fk FOREIGN KEY (restriccion_id)
                REFERENCES restricciones_autorizado(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // HU 23: un ayudante sólo recoge si un tutor avisó ese día que irá él. Vale el último aviso del día.
    await pool.query(`
        CREATE TABLE IF NOT EXISTS avisos_recogida (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            menor_id BIGINT UNSIGNED NOT NULL,
            fecha DATE NOT NULL,
            ayudante_id BIGINT UNSIGNED NOT NULL,
            tutor_id BIGINT UNSIGNED NOT NULL,
            medio ENUM('llamada', 'mensaje', 'presencial') NOT NULL,
            hora_aviso TIME NOT NULL,
            registrado_por INT UNSIGNED NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            KEY avisos_recogida_menor_fecha_idx (menor_id, fecha),
            CONSTRAINT avisos_recogida_menor_fk FOREIGN KEY (menor_id) REFERENCES menores(id) ON DELETE CASCADE,
            CONSTRAINT avisos_recogida_ayudante_fk FOREIGN KEY (ayudante_id)
                REFERENCES autorizados_menor(id) ON DELETE CASCADE,
            CONSTRAINT avisos_recogida_tutor_fk FOREIGN KEY (tutor_id)
                REFERENCES autorizados_menor(id) ON DELETE CASCADE,
            CONSTRAINT avisos_recogida_usuario_fk FOREIGN KEY (registrado_por)
                REFERENCES usuarios(id) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // HU 28: recogida después de las 16:00. Aviso → justificación → reporte → DIF; un retraso avisado
    // y justificado usa una de las 3 oportunidades por menor y año calendario.
    await pool.query(`
        CREATE TABLE IF NOT EXISTS recogidas_tardias (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            menor_id BIGINT UNSIGNED NOT NULL,
            recepcion_id BIGINT UNSIGNED NOT NULL,
            fecha DATE NOT NULL,
            aviso_familia BOOLEAN NOT NULL,
            aviso_por VARCHAR(160) NULL,
            aviso_hora TIME NULL,
            justificacion VARCHAR(1000) NULL,
            justificada BOOLEAN NOT NULL DEFAULT FALSE,
            oportunidad_numero TINYINT UNSIGNED NULL,
            reporte_descripcion VARCHAR(1000) NULL,
            reporte_hora TIME NULL,
            canalizar_dif BOOLEAN NOT NULL DEFAULT FALSE,
            prueba BOOLEAN NOT NULL DEFAULT FALSE,
            registrado_por INT UNSIGNED NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            UNIQUE KEY recogidas_tardias_recepcion_unica (recepcion_id),
            UNIQUE KEY recogidas_tardias_menor_fecha_unica (menor_id, fecha),
            CONSTRAINT recogidas_tardias_menor_fk FOREIGN KEY (menor_id) REFERENCES menores(id),
            CONSTRAINT recogidas_tardias_recepcion_fk FOREIGN KEY (recepcion_id) REFERENCES recepciones(id),
            CONSTRAINT recogidas_tardias_usuario_fk FOREIGN KEY (registrado_por)
                REFERENCES usuarios(id) ON DELETE SET NULL,
            CONSTRAINT recogidas_tardias_oportunidad_valida CHECK (oportunidad_numero IS NULL OR oportunidad_numero BETWEEN 1 AND 3)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // HU 23, 25, 26 y 27: una entrega por recepción aceptada. Cierra la jornada del menor.
    await pool.query(`
        CREATE TABLE IF NOT EXISTS entregas (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            menor_id BIGINT UNSIGNED NOT NULL,
            recepcion_id BIGINT UNSIGNED NOT NULL,
            fecha_operativa DATE NOT NULL,
            hora_entrega TIME NOT NULL,
            horario ENUM('anticipada', 'ordinaria', 'tardia') NOT NULL,
            motivo_anticipada VARCHAR(500) NULL,
            receptor_tipo ENUM('tutor', 'ayudante', 'dif') NOT NULL,
            autorizado_id BIGINT UNSIGNED NULL,
            receptor_nombre VARCHAR(160) NOT NULL,
            receptor_relacion VARCHAR(100) NOT NULL,
            identidad_verificada BOOLEAN NOT NULL,
            identificacion_en_expediente BOOLEAN NOT NULL DEFAULT FALSE,
            aviso_recogida_id BIGINT UNSIGNED NULL,
            recogida_tardia_id BIGINT UNSIGNED NULL,
            dif_folio VARCHAR(80) NULL,
            medicamento_devuelto BOOLEAN NULL,
            dosificador_devuelto BOOLEAN NULL,
            devolucion_observacion VARCHAR(500) NULL,
            acuse_recibido BOOLEAN NOT NULL,
            entregado_por INT UNSIGNED NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            UNIQUE KEY entregas_recepcion_unica (recepcion_id),
            UNIQUE KEY entregas_menor_fecha_unica (menor_id, fecha_operativa),
            KEY entregas_fecha_idx (fecha_operativa),
            CONSTRAINT entregas_menor_fk FOREIGN KEY (menor_id) REFERENCES menores(id),
            CONSTRAINT entregas_recepcion_fk FOREIGN KEY (recepcion_id) REFERENCES recepciones(id),
            CONSTRAINT entregas_autorizado_fk FOREIGN KEY (autorizado_id)
                REFERENCES autorizados_menor(id) ON DELETE SET NULL,
            CONSTRAINT entregas_aviso_fk FOREIGN KEY (aviso_recogida_id)
                REFERENCES avisos_recogida(id) ON DELETE SET NULL,
            CONSTRAINT entregas_tardia_fk FOREIGN KEY (recogida_tardia_id)
                REFERENCES recogidas_tardias(id) ON DELETE SET NULL,
            CONSTRAINT entregas_usuario_fk FOREIGN KEY (entregado_por)
                REFERENCES usuarios(id) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    // Avisos del día que se comunicaron a quien recogió: uno por fila.
    await pool.query(`
        CREATE TABLE IF NOT EXISTS entrega_avisos (
            entrega_id BIGINT UNSIGNED NOT NULL,
            orden TINYINT UNSIGNED NOT NULL,
            clave VARCHAR(40) NOT NULL,
            titulo VARCHAR(120) NOT NULL,
            elementos SMALLINT UNSIGNED NOT NULL DEFAULT 0,
            PRIMARY KEY (entrega_id, orden),
            CONSTRAINT entrega_avisos_fk FOREIGN KEY (entrega_id) REFERENCES entregas(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // Una entrega y una recogida tardía por menor y día. Las tablas creadas antes con un índice simple
    // reciben el índice único (están vacías hasta que se usa la salida).
    for (const [table, oldIndex, newIndex, columns] of [
        ['entregas', 'entregas_menor_fecha_idx', 'entregas_menor_fecha_unica', 'menor_id, fecha_operativa'],
        ['recogidas_tardias', 'recogidas_tardias_menor_fecha_idx', 'recogidas_tardias_menor_fecha_unica', 'menor_id, fecha']
    ]) {
        const [indexes] = await pool.execute(`
            SELECT DISTINCT INDEX_NAME FROM information_schema.STATISTICS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME IN (?, ?)
        `, [table, oldIndex, newIndex]);
        const names = new Set(indexes.map((row) => row.INDEX_NAME));
        if (!names.has(newIndex)) {
            await pool.query(`ALTER TABLE ${table} ADD UNIQUE KEY ${newIndex} (${columns})${names.has(oldIndex) ? `, DROP INDEX ${oldIndex}` : ''}`);
        }
    }
}

// Sprint 7 · continuidad del servicio (HU 29 a HU 33). Sólo crea tablas nuevas: no modifica datos existentes.
async function initializeContinuityTables(pool) {
    // HU 29, 30 y 33: baja o egreso por edad, con acuse; el reingreso cierra la baja y apunta a la nueva
    // inscripción. Una sola baja abierta por menor; el expediente nunca se borra. MySQL no admite borrado en
    // cascada sobre la columna base de una columna generada, por eso `menor_id` no lleva ON DELETE CASCADE.
    await pool.query(`
        CREATE TABLE IF NOT EXISTS bajas_menor (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            menor_id BIGINT UNSIGNED NOT NULL,
            tipo ENUM('baja', 'egreso_edad') NOT NULL,
            motivo ENUM('voluntaria', 'preescolar', 'domicilio', 'expulsion', 'otro', 'edad') NOT NULL,
            detalle VARCHAR(1000) NULL,
            fecha_baja DATE NOT NULL,
            acuse_aceptado BOOLEAN NOT NULL,
            acuse_autorizado_id BIGINT UNSIGNED NULL,
            acuse_nombre VARCHAR(160) NOT NULL,
            acuse_relacion VARCHAR(100) NULL,
            inscripcion_id BIGINT UNSIGNED NULL,
            grupo_id BIGINT UNSIGNED NULL,
            ciclo VARCHAR(9) NULL,
            registrada_por INT UNSIGNED NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            reingreso_at DATETIME NULL,
            reingreso_por INT UNSIGNED NULL,
            reingreso_inscripcion_id BIGINT UNSIGNED NULL,
            reingreso_observacion VARCHAR(500) NULL,
            menor_baja_activa BIGINT UNSIGNED GENERATED ALWAYS AS
                (CASE WHEN reingreso_at IS NULL THEN menor_id ELSE NULL END) STORED,
            PRIMARY KEY (id),
            UNIQUE KEY bajas_menor_activa_unica (menor_baja_activa),
            KEY bajas_menor_historial_idx (menor_id, created_at),
            KEY bajas_fecha_idx (fecha_baja),
            CONSTRAINT bajas_menor_fk FOREIGN KEY (menor_id) REFERENCES menores(id),
            CONSTRAINT bajas_acuse_fk FOREIGN KEY (acuse_autorizado_id)
                REFERENCES autorizados_menor(id) ON DELETE SET NULL,
            CONSTRAINT bajas_inscripcion_fk FOREIGN KEY (inscripcion_id)
                REFERENCES inscripciones_grupo(id) ON DELETE SET NULL,
            CONSTRAINT bajas_grupo_fk FOREIGN KEY (grupo_id) REFERENCES grupos(id) ON DELETE SET NULL,
            CONSTRAINT bajas_registrada_fk FOREIGN KEY (registrada_por)
                REFERENCES usuarios(id) ON DELETE SET NULL,
            CONSTRAINT bajas_reingreso_fk FOREIGN KEY (reingreso_por)
                REFERENCES usuarios(id) ON DELETE SET NULL,
            CONSTRAINT bajas_reingreso_inscripcion_fk FOREIGN KEY (reingreso_inscripcion_id)
                REFERENCES inscripciones_grupo(id) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // HU 29: aviso automático al responsable del grupo ("Juanito ya no va a venir"), sin el motivo.
    await pool.query(`
        CREATE TABLE IF NOT EXISTS avisos_responsable (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            responsable_id INT UNSIGNED NOT NULL,
            menor_id BIGINT UNSIGNED NOT NULL,
            grupo_id BIGINT UNSIGNED NULL,
            tipo ENUM('baja', 'egreso_edad', 'reingreso') NOT NULL,
            mensaje VARCHAR(255) NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            leido_at DATETIME NULL,
            PRIMARY KEY (id),
            KEY avisos_responsable_pendientes_idx (responsable_id, leido_at),
            CONSTRAINT avisos_responsable_usuario_fk FOREIGN KEY (responsable_id)
                REFERENCES usuarios(id) ON DELETE CASCADE,
            CONSTRAINT avisos_responsable_menor_fk FOREIGN KEY (menor_id) REFERENCES menores(id) ON DELETE CASCADE,
            CONSTRAINT avisos_responsable_grupo_fk FOREIGN KEY (grupo_id) REFERENCES grupos(id) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // HU 31: preinscripción y lista de espera. El orden es la fecha de solicitud (hora del servidor).
    await pool.query(`
        CREATE TABLE IF NOT EXISTS solicitudes_espera (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            solicitada_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            grupo_id BIGINT UNSIGNED NOT NULL,
            turno ENUM('matutino') NOT NULL DEFAULT 'matutino',
            nacido BOOLEAN NOT NULL,
            fecha_nacimiento DATE NOT NULL,
            menor_nombre VARCHAR(120) NULL,
            menor_apellido_paterno VARCHAR(100) NULL,
            menor_apellido_materno VARCHAR(100) NULL,
            contacto_nombre VARCHAR(60) NOT NULL,
            contacto_apellido_paterno VARCHAR(48) NOT NULL,
            contacto_apellido_materno VARCHAR(48) NULL,
            contacto_relacion VARCHAR(20) NOT NULL,
            contacto_telefono VARCHAR(30) NOT NULL,
            observaciones VARCHAR(500) NULL,
            estado ENUM('en_espera', 'vacante_ofrecida', 'inscrita', 'rechazada', 'vencida', 'cancelada')
                NOT NULL DEFAULT 'en_espera',
            registrada_por INT UNSIGNED NULL,
            cerrada_at DATETIME NULL,
            cerrada_por INT UNSIGNED NULL,
            motivo_cierre VARCHAR(255) NULL,
            menor_id BIGINT UNSIGNED NULL,
            PRIMARY KEY (id),
            KEY solicitudes_fila_idx (grupo_id, estado, solicitada_at),
            CONSTRAINT solicitudes_grupo_fk FOREIGN KEY (grupo_id) REFERENCES grupos(id),
            CONSTRAINT solicitudes_menor_fk FOREIGN KEY (menor_id) REFERENCES menores(id) ON DELETE SET NULL,
            CONSTRAINT solicitudes_registrada_fk FOREIGN KEY (registrada_por)
                REFERENCES usuarios(id) ON DELETE SET NULL,
            CONSTRAINT solicitudes_cerrada_fk FOREIGN KEY (cerrada_por)
                REFERENCES usuarios(id) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // Cada vacante ofrecida, con su plazo de 3 días y su resultado. Una oferta pendiente por solicitud;
    // mientras está vigente aparta un lugar del cupo de la sala.
    await pool.query(`
        CREATE TABLE IF NOT EXISTS ofertas_vacante (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            solicitud_id BIGINT UNSIGNED NOT NULL,
            grupo_id BIGINT UNSIGNED NOT NULL,
            ofrecida_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            vence_el DATE NOT NULL,
            resultado ENUM('pendiente', 'aceptada', 'rechazada', 'vencida') NOT NULL DEFAULT 'pendiente',
            ofrecida_por INT UNSIGNED NULL,
            cerrada_at DATETIME NULL,
            cerrada_por INT UNSIGNED NULL,
            observacion VARCHAR(255) NULL,
            solicitud_pendiente BIGINT UNSIGNED GENERATED ALWAYS AS
                (CASE WHEN resultado = 'pendiente' THEN solicitud_id ELSE NULL END) STORED,
            PRIMARY KEY (id),
            UNIQUE KEY ofertas_pendiente_unica (solicitud_pendiente),
            KEY ofertas_grupo_idx (grupo_id, resultado, vence_el),
            CONSTRAINT ofertas_solicitud_fk FOREIGN KEY (solicitud_id) REFERENCES solicitudes_espera(id),
            CONSTRAINT ofertas_grupo_fk FOREIGN KEY (grupo_id) REFERENCES grupos(id),
            CONSTRAINT ofertas_ofrecida_fk FOREIGN KEY (ofrecida_por)
                REFERENCES usuarios(id) ON DELETE SET NULL,
            CONSTRAINT ofertas_cerrada_fk FOREIGN KEY (cerrada_por)
                REFERENCES usuarios(id) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // HU 32: pagos de cuota semanal (un pago mal capturado se anula con motivo, no se borra).
    await pool.query(`
        CREATE TABLE IF NOT EXISTS pagos_cuota (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            menor_id BIGINT UNSIGNED NOT NULL,
            fecha_pago DATE NOT NULL,
            importe DECIMAL(10,2) NOT NULL,
            referencia VARCHAR(80) NULL,
            observacion VARCHAR(255) NULL,
            registrado_por INT UNSIGNED NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            anulado_at DATETIME NULL,
            anulado_por INT UNSIGNED NULL,
            motivo_anulacion VARCHAR(255) NULL,
            PRIMARY KEY (id),
            KEY pagos_menor_idx (menor_id, anulado_at, fecha_pago),
            CONSTRAINT pagos_menor_fk FOREIGN KEY (menor_id) REFERENCES menores(id) ON DELETE CASCADE,
            CONSTRAINT pagos_registrado_fk FOREIGN KEY (registrado_por) REFERENCES usuarios(id) ON DELETE SET NULL,
            CONSTRAINT pagos_anulado_fk FOREIGN KEY (anulado_por) REFERENCES usuarios(id) ON DELETE SET NULL,
            CONSTRAINT pagos_importe_valido CHECK (importe > 0 AND importe <= 100000)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // HU 32: prórroga autorizada para pagar un adeudo: quién la aprobó, el plazo y el adeudo de ese momento.
    await pool.query(`
        CREATE TABLE IF NOT EXISTS prorrogas_cuota (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            menor_id BIGINT UNSIGNED NOT NULL,
            importe_adeudado DECIMAL(10,2) NOT NULL,
            semanas_adeudadas SMALLINT UNSIGNED NOT NULL,
            plazo DATE NOT NULL,
            motivo VARCHAR(500) NOT NULL,
            aprobada_por INT UNSIGNED NULL,
            aprobada_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            KEY prorrogas_menor_idx (menor_id, plazo),
            CONSTRAINT prorrogas_menor_fk FOREIGN KEY (menor_id) REFERENCES menores(id) ON DELETE CASCADE,
            CONSTRAINT prorrogas_aprobada_fk FOREIGN KEY (aprobada_por) REFERENCES usuarios(id) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
}

// ---------------------------------------------------------------------------------------------------------
// Tercera forma normal. Cada conversión copia los datos dentro de una transacción con su marca en
// `schema_migraciones` y, ya confirmada, quita la columna anterior (MySQL no permite DDL en la transacción).
// Si el arranque se interrumpe entre los dos pasos, la marca evita copiar dos veces y la columna se quita
// en el siguiente arranque.
// ---------------------------------------------------------------------------------------------------------

const LEGACY_CHILD_COLUMNS = [
    'madre_autorizada', 'padre_autorizado', 'tercero_autorizado',
    'madre_nombre', 'madre_apellido_paterno', 'madre_apellido_materno', 'madre_telefono',
    'padre_nombre', 'padre_apellido_paterno', 'padre_apellido_materno', 'padre_telefono',
    'tercero_nombre', 'tercero_apellido_paterno', 'tercero_apellido_materno', 'tercero_telefono', 'tercero_parentesco'
];
const SURNAMES_SQL = "CONCAT_WS(' ', apellido_paterno, NULLIF(apellido_materno, ''))";
// Nombre completo de un autorizado: de sus campos separados o, en una persona anterior, del texto que se capturó.
const FULL_NAME_SQL = "COALESCE(NULLIF(CONCAT_WS(' ', NULLIF(nombre, ''), NULLIF(apellido_paterno, ''), NULLIF(apellido_materno, '')), ''), nombre_anterior)";
// Dosis y cantidad en texto («5 ML», «1 FRASCO») calculadas del número y la unidad. El número convertido a texto
// lleva la intercalación de la tabla de forma explícita: sin ella MySQL rechaza la mezcla con la de la columna.
const derivedAmountSql = (number, unit) => `NULLIF(CONCAT_WS(' ', CAST(TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM ${number})) AS CHAR(20)) COLLATE utf8mb4_unicode_ci, NULLIF(${unit}, '')), '')`;
const DOSE_SQL = derivedAmountSql('medicamento_dosis_cantidad', 'medicamento_dosis_unidad');
const AMOUNT_SQL = derivedAmountSql('medicamento_cantidad_numero', 'medicamento_presentacion');

async function runDataMigration(pool, name, migrate) {
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const [marker] = await connection.execute('INSERT IGNORE INTO schema_migraciones (nombre) VALUES (?)', [name]);
        if (!marker.affectedRows) {
            await connection.rollback();
            return false;
        }
        const detail = await migrate(connection);
        await connection.execute('UPDATE schema_migraciones SET detalle = ? WHERE nombre = ?', [detail, name]);
        await connection.commit();
        console.log(`Migración ${name}: ${detail}.`);
        return true;
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
}

async function indexExists(db, table, index) {
    const [rows] = await db.query(`
        SELECT 1 FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1
    `, [table, index]);
    return rows.length > 0;
}

async function constraintExists(db, table, constraint) {
    const [rows] = await db.query(`
        SELECT 1 FROM information_schema.TABLE_CONSTRAINTS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_NAME = ? LIMIT 1
    `, [table, constraint]);
    return rows.length > 0;
}

// Devuelve la colonia del catálogo para un domicilio anterior y la agrega si falta. El código postal
// manda: si ya está en el catálogo, sus municipio y estado son los del catálogo.
async function legacyColonia(db, { codigo_postal: code, colonia, municipio, estado }) {
    const [[postal]] = await db.execute('SELECT codigo_postal FROM codigos_postales WHERE codigo_postal = ?', [code]);
    if (!postal) {
        if (!municipio || !estado) return null;
        const [state] = await db.execute(
            'INSERT INTO estados (nombre) VALUES (?) ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)', [estado]);
        const [town] = await db.execute(
            'INSERT INTO municipios (estado_id, nombre) VALUES (?, ?) ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)',
            [state.insertId, municipio]);
        await db.execute('INSERT IGNORE INTO codigos_postales (codigo_postal, municipio_id) VALUES (?, ?)', [code, town.insertId]);
    }
    if (!colonia) return null;
    const [row] = await db.execute(
        'INSERT INTO colonias (codigo_postal, nombre) VALUES (?, ?) ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)',
        [code, colonia]);
    return row.insertId;
}

// `autorizados_menor`: `nombre_completo` deja de guardarse y se calcula. El texto de las personas anteriores
// sin nombre separado pasa a `nombre_anterior`, el único lugar donde existe.
async function normalizeAuthorizedNames(pool) {
    let columns = await tableColumns(pool, 'autorizados_menor');
    if (!columns.has('nombre_anterior')) {
        await pool.query('ALTER TABLE autorizados_menor ADD COLUMN nombre_anterior VARCHAR(160) NULL AFTER apellido_materno');
    }
    const fullName = columns.get('nombre_completo');
    if (fullName && !/GENERATED/i.test(fullName.extra)) {
        await runDataMigration(pool, 'autorizados_nombre_3fn', async (db) => {
            const [result] = await db.query(`
                UPDATE autorizados_menor SET nombre_anterior = nombre_completo
                WHERE (nombre IS NULL OR nombre = '') AND nombre_anterior IS NULL
            `);
            return `${result.affectedRows} nombres anteriores conservados en nombre_anterior`;
        });
        await pool.query('ALTER TABLE autorizados_menor DROP COLUMN nombre_completo');
    }
    columns = await tableColumns(pool, 'autorizados_menor');
    if (!columns.has('nombre_completo')) {
        await pool.query(`
            ALTER TABLE autorizados_menor
            ADD COLUMN nombre_completo VARCHAR(160) GENERATED ALWAYS AS (${FULL_NAME_SQL}) VIRTUAL AFTER nombre_anterior
        `);
    }
}

// `menores`: sin la ficha de 3 personas, con `apellidos` calculado y con el domicilio como llave a la colonia.
export async function normalizeChildrenTable(pool) {
    let columns = await tableColumns(pool, 'menores');

    // 1. La ficha de 3 personas ya se copió a `autorizados_menor` (migración «autorizados_5_personas»).
    const legacy = LEGACY_CHILD_COLUMNS.filter((column) => columns.has(column));
    if (legacy.length) {
        const [[applied]] = await pool.query(
            "SELECT COUNT(*) AS total FROM schema_migraciones WHERE nombre = 'autorizados_5_personas'");
        if (Number(applied.total)) {
            await pool.query(`ALTER TABLE menores ${legacy.map((column) => `DROP COLUMN ${column}`).join(', ')}`);
            console.log(`Ficha de 3 personas retirada de menores (${legacy.length} columnas).`);
        }
    }
    if (await tableExists(pool, 'identificaciones_autorizados')) {
        const [[pending]] = await pool.query('SELECT COUNT(*) AS total FROM identificaciones_autorizados');
        if (!Number(pending.total)) await pool.query('DROP TABLE identificaciones_autorizados');
    }

    // 2. `apellidos` deja de guardarse: se calcula de paterno y materno.
    const surnames = columns.get('apellidos');
    if (surnames && !/GENERATED/i.test(surnames.extra)) {
        await runDataMigration(pool, 'menores_apellidos_3fn', async (db) => {
            const [rows] = await db.query(
                "SELECT id, apellidos FROM menores WHERE apellido_paterno IS NULL OR apellido_paterno = '' FOR UPDATE");
            for (const row of rows) {
                const [paterno, materno] = splitLegacySurnames(row.apellidos);
                await db.execute('UPDATE menores SET apellido_paterno = ?, apellido_materno = ? WHERE id = ?',
                    [paterno, materno, row.id]);
            }
            return `${rows.length} fichas con los apellidos separados`;
        });
        if (await indexExists(pool, 'menores', 'menores_nombre_idx')) await pool.query('ALTER TABLE menores DROP INDEX menores_nombre_idx');
        await pool.query('ALTER TABLE menores DROP COLUMN apellidos');
        columns = await tableColumns(pool, 'menores');
    }
    if (!columns.has('apellidos')) {
        await pool.query(`
            ALTER TABLE menores
            MODIFY COLUMN apellido_paterno VARCHAR(100) NOT NULL,
            ADD COLUMN apellidos VARCHAR(201) GENERATED ALWAYS AS (${SURNAMES_SQL}) VIRTUAL AFTER apellido_materno
        `);
    }
    if (!(await indexExists(pool, 'menores', 'menores_nombre_idx'))) {
        await pool.query('ALTER TABLE menores ADD KEY menores_nombre_idx (apellidos, nombre)');
    }

    // 3. El domicilio guarda la colonia del catálogo; el código postal, el municipio y el estado salen de ella.
    columns = await tableColumns(pool, 'menores');
    if (!columns.has('colonia_id')) {
        await pool.query('ALTER TABLE menores ADD COLUMN colonia_id BIGINT UNSIGNED NULL AFTER numero_interior');
    }
    if (columns.has('codigo_postal')) {
        await runDataMigration(pool, 'menores_domicilio_3fn', async (db) => {
            const [rows] = await db.query(`
                SELECT id, codigo_postal, colonia, municipio, estado FROM menores
                WHERE codigo_postal IS NOT NULL AND colonia_id IS NULL FOR UPDATE
            `);
            let linked = 0;
            for (const row of rows) {
                const coloniaId = await legacyColonia(db, row);
                if (!coloniaId) continue;
                await db.execute('UPDATE menores SET colonia_id = ? WHERE id = ?', [coloniaId, row.id]);
                linked += 1;
            }
            return `${linked} de ${rows.length} domicilios ligados a su colonia`;
        });
        await pool.query(`ALTER TABLE menores ${['codigo_postal', 'colonia', 'municipio', 'estado']
            .filter((column) => columns.has(column)).map((column) => `DROP COLUMN ${column}`).join(', ')}`);
    }
    if (!(await constraintExists(pool, 'menores', 'menores_colonia_fk'))) {
        await pool.query(`
            ALTER TABLE menores
            ADD CONSTRAINT menores_colonia_fk FOREIGN KEY (colonia_id) REFERENCES colonias(id)
        `);
    }
}

// Listas guardadas en una sola columna → tablas hijas, y textos que se derivaban de otras columnas →
// columnas calculadas.
export async function normalizeListColumns(pool) {
    const receptions = await tableColumns(pool, 'recepciones');
    if (receptions.has('motivos_json')) {
        await runDataMigration(pool, 'recepcion_motivos_3fn', async (db) => {
            const [result] = await db.query(`
                INSERT IGNORE INTO recepcion_motivos (recepcion_id, orden, motivo)
                SELECT r.id, j.orden, j.motivo
                FROM recepciones r,
                     JSON_TABLE(r.motivos_json, '$[*]' COLUMNS (orden FOR ORDINALITY, motivo VARCHAR(1000) PATH '$')) j
                WHERE j.motivo IS NOT NULL
            `);
            return `${result.affectedRows} motivos copiados`;
        });
        await pool.query('ALTER TABLE recepciones DROP COLUMN motivos_json');
    }
    if (receptions.has('medicamento_horario')) {
        await runDataMigration(pool, 'recepcion_horarios_3fn', async (db) => {
            const [rows] = await db.query(
                'SELECT id, medicamento_horario FROM recepciones WHERE medicamento_horario IS NOT NULL FOR UPDATE');
            let times = 0;
            for (const row of rows) {
                for (const time of medicationTimesFromText(row.medicamento_horario)) {
                    await db.execute('INSERT IGNORE INTO recepcion_medicamento_horarios (recepcion_id, hora) VALUES (?, ?)', [row.id, time]);
                    times += 1;
                }
            }
            return `${times} horas de ${rows.length} recetas`;
        });
        await pool.query('ALTER TABLE recepciones DROP COLUMN medicamento_horario');
    }
    const doseColumn = receptions.get('medicamento_dosis');
    if (doseColumn && !/GENERATED/i.test(doseColumn.extra)) {
        await runDataMigration(pool, 'recepcion_dosis_3fn', async (db) => {
            const [rows] = await db.query(`
                SELECT id, medicamento_dosis, medicamento_cantidad FROM recepciones
                WHERE (medicamento_dosis IS NOT NULL AND medicamento_dosis_cantidad IS NULL AND medicamento_dosis_unidad IS NULL)
                   OR (medicamento_cantidad IS NOT NULL AND medicamento_cantidad_numero IS NULL AND medicamento_presentacion IS NULL)
                FOR UPDATE
            `);
            for (const row of rows) {
                const dose = parseLegacyAmount(row.medicamento_dosis, 20);
                const amount = parseLegacyAmount(row.medicamento_cantidad, 30);
                await db.execute(`
                    UPDATE recepciones SET
                        medicamento_dosis_cantidad = COALESCE(medicamento_dosis_cantidad, ?),
                        medicamento_dosis_unidad = COALESCE(medicamento_dosis_unidad, ?),
                        medicamento_cantidad_numero = COALESCE(medicamento_cantidad_numero, ?),
                        medicamento_presentacion = COALESCE(medicamento_presentacion, ?)
                    WHERE id = ?
                `, [dose.amount, dose.unit, amount.amount, amount.unit, row.id]);
            }
            return `${rows.length} recetas anteriores con dosis y cantidad separadas`;
        });
        const stored = ['medicamento_dosis', 'medicamento_cantidad']
            .filter((column) => receptions.has(column) && !/GENERATED/i.test(receptions.get(column).extra));
        await pool.query(`ALTER TABLE recepciones ${stored.map((column) => `DROP COLUMN ${column}`).join(', ')}`);
    }
    // Se agregan aparte: si un arranque se interrumpe después de retirar las anteriores, el siguiente las crea.
    const derived = await tableColumns(pool, 'recepciones');
    const missingDerived = [
        ['medicamento_dosis', `ADD COLUMN medicamento_dosis VARCHAR(100) GENERATED ALWAYS AS (${DOSE_SQL}) VIRTUAL AFTER medicamento_dosis_unidad`],
        ['medicamento_cantidad', `ADD COLUMN medicamento_cantidad VARCHAR(100) GENERATED ALWAYS AS (${AMOUNT_SQL}) VIRTUAL AFTER medicamento_presentacion`]
    ].filter(([column]) => !derived.has(column)).map(([, clause]) => clause);
    if (missingDerived.length) await pool.query(`ALTER TABLE recepciones ${missingDerived.join(', ')}`);

    if ((await tableColumns(pool, 'pertenencias_semana')).has('articulos')) {
        await runDataMigration(pool, 'pertenencias_articulos_3fn', async (db) => {
            const [result] = await db.query(`
                INSERT IGNORE INTO pertenencias_articulos (pertenencia_id, articulo)
                SELECT p.id, j.articulo
                FROM pertenencias_semana p,
                     JSON_TABLE(CONCAT('["', REPLACE(p.articulos, ',', '","'), '"]'), '$[*]' COLUMNS (articulo VARCHAR(20) PATH '$')) j
                WHERE j.articulo IN ('cobija', 'sabana', 'ropa_cambio')
            `);
            return `${result.affectedRows} artículos copiados`;
        });
        await pool.query('ALTER TABLE pertenencias_semana DROP COLUMN articulos');
    }

    if ((await tableColumns(pool, 'entregas')).has('avisos_json')) {
        await runDataMigration(pool, 'entrega_avisos_3fn', async (db) => {
            const [result] = await db.query(`
                INSERT IGNORE INTO entrega_avisos (entrega_id, orden, clave, titulo, elementos)
                SELECT e.id, j.orden, j.clave, j.titulo, COALESCE(j.elementos, 0)
                FROM entregas e,
                     JSON_TABLE(e.avisos_json, '$[*]' COLUMNS (
                         orden FOR ORDINALITY, clave VARCHAR(40) PATH '$.clave',
                         titulo VARCHAR(120) PATH '$.titulo', elementos SMALLINT UNSIGNED PATH '$.elementos')) j
                WHERE j.clave IS NOT NULL
            `);
            return `${result.affectedRows} avisos copiados`;
        });
        await pool.query('ALTER TABLE entregas DROP COLUMN avisos_json');
    }

    if (await tableExists(pool, 'vialidades_cache')) {
        await runDataMigration(pool, 'vialidades_3fn', async (db) => {
            await db.query(`
                INSERT IGNORE INTO vialidades_municipios (cve_ent, cve_mun, consultado_at)
                SELECT cve_ent, cve_mun, updated_at FROM vialidades_cache
            `);
            const [result] = await db.query(`
                INSERT IGNORE INTO vialidades (cve_ent, cve_mun, nombre)
                SELECT c.cve_ent, c.cve_mun, j.nombre
                FROM vialidades_cache c,
                     JSON_TABLE(c.nombres_json, '$[*]' COLUMNS (nombre VARCHAR(255) PATH '$')) j
                WHERE j.nombre IS NOT NULL AND j.nombre <> ''
            `);
            return `${result.affectedRows} calles copiadas`;
        });
        await pool.query('DROP TABLE vialidades_cache');
    }
}
