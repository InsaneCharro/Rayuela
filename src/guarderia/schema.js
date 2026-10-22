import { AUTHORIZED_COLUMNS } from './authorized-people.js';

export async function initializePostalCatalogTable(pool) {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS codigos_postales (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            codigo_postal CHAR(5) NOT NULL,
            colonia VARCHAR(160) NOT NULL,
            municipio VARCHAR(160) NOT NULL,
            estado VARCHAR(100) NOT NULL,
            PRIMARY KEY (id),
            KEY codigos_postales_codigo_idx (codigo_postal)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
}

export async function initializeGuarderiaTables(pool) {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS menores (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            nombre VARCHAR(120) NOT NULL,
            apellidos VARCHAR(255) NOT NULL,
            apellido_paterno VARCHAR(100) NULL,
            apellido_materno VARCHAR(100) NULL,
            fecha_nacimiento DATE NOT NULL,
            madre_autorizada VARCHAR(160) NULL,
            padre_autorizado VARCHAR(160) NULL,
            tercero_autorizado VARCHAR(160) NULL,
            madre_nombre VARCHAR(60) NULL,
            madre_apellido_paterno VARCHAR(48) NULL,
            madre_apellido_materno VARCHAR(48) NULL,
            madre_telefono VARCHAR(30) NULL,
            padre_nombre VARCHAR(60) NULL,
            padre_apellido_paterno VARCHAR(48) NULL,
            padre_apellido_materno VARCHAR(48) NULL,
            padre_telefono VARCHAR(30) NULL,
            tercero_nombre VARCHAR(60) NULL,
            tercero_apellido_paterno VARCHAR(48) NULL,
            tercero_apellido_materno VARCHAR(48) NULL,
            tercero_telefono VARCHAR(30) NULL,
            tercero_parentesco VARCHAR(100) NULL,
            calle VARCHAR(160) NULL,
            numero_exterior VARCHAR(20) NULL,
            numero_interior VARCHAR(20) NULL,
            codigo_postal CHAR(5) NULL,
            colonia VARCHAR(160) NULL,
            municipio VARCHAR(160) NULL,
            estado VARCHAR(100) NULL,
            foto_contenido MEDIUMBLOB NULL,
            foto_mime VARCHAR(20) NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            KEY menores_nombre_idx (apellidos, nombre)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // Las fichas anteriores conservan el texto completo en `apellidos`.
    // No se separa automáticamente porque un apellido puede contener varias palabras.
    const [surnameColumns] = await pool.execute(`
        SELECT COLUMN_NAME, CHARACTER_MAXIMUM_LENGTH FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'menores'
          AND COLUMN_NAME IN ('apellidos', 'apellido_paterno', 'apellido_materno')
    `);
    const existingSurnameColumns = new Set(surnameColumns.map((row) => row.COLUMN_NAME));
    if (!existingSurnameColumns.has('apellido_paterno')) {
        await pool.query('ALTER TABLE menores ADD COLUMN apellido_paterno VARCHAR(100) NULL AFTER apellidos');
    }
    if (!existingSurnameColumns.has('apellido_materno')) {
        await pool.query('ALTER TABLE menores ADD COLUMN apellido_materno VARCHAR(100) NULL AFTER apellido_paterno');
    }
    if (Number(surnameColumns.find((row) => row.COLUMN_NAME === 'apellidos')?.CHARACTER_MAXIMUM_LENGTH) < 255) {
        await pool.query('ALTER TABLE menores MODIFY COLUMN apellidos VARCHAR(255) NOT NULL');
    }

    // Los nombres completos anteriores se conservan sin intentar separar sus apellidos.
    const [personColumns] = await pool.execute(`
        SELECT COLUMN_NAME FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'menores'
    `);
    const existingPersonColumns = new Set(personColumns.map((row) => row.COLUMN_NAME));
    const personDefinitions = {
        madre_nombre: 'VARCHAR(60)', madre_apellido_paterno: 'VARCHAR(48)',
        madre_apellido_materno: 'VARCHAR(48)', madre_telefono: 'VARCHAR(30)',
        padre_nombre: 'VARCHAR(60)', padre_apellido_paterno: 'VARCHAR(48)',
        padre_apellido_materno: 'VARCHAR(48)', padre_telefono: 'VARCHAR(30)',
        tercero_nombre: 'VARCHAR(60)', tercero_apellido_paterno: 'VARCHAR(48)',
        tercero_apellido_materno: 'VARCHAR(48)', tercero_telefono: 'VARCHAR(30)',
        tercero_parentesco: 'VARCHAR(100)'
    };
    const missingPersonColumns = AUTHORIZED_COLUMNS
        .filter((column) => personDefinitions[column] && !existingPersonColumns.has(column));
    if (missingPersonColumns.length) {
        await pool.query(`ALTER TABLE menores ${missingPersonColumns
            .map((column) => `ADD COLUMN ${column} ${personDefinitions[column]} NULL`).join(', ')}`);
    }

    const addressDefinitions = {
        calle: 'VARCHAR(160)', numero_exterior: 'VARCHAR(20)',
        numero_interior: 'VARCHAR(20)', codigo_postal: 'CHAR(5)',
        colonia: 'VARCHAR(160)', municipio: 'VARCHAR(160)', estado: 'VARCHAR(100)'
    };
    const missingAddressColumns = Object.keys(addressDefinitions)
        .filter((column) => !existingPersonColumns.has(column));
    if (missingAddressColumns.length) {
        await pool.query(`ALTER TABLE menores ${missingAddressColumns
            .map((column) => `ADD COLUMN ${column} ${addressDefinitions[column]} NULL`).join(', ')}`);
    }
    const missingPhotoColumns = ['foto_contenido', 'foto_mime']
        .filter((column) => !existingPersonColumns.has(column));
    if (missingPhotoColumns.length) {
        const definitions = { foto_contenido: 'MEDIUMBLOB', foto_mime: 'VARCHAR(20)' };
        await pool.query(`ALTER TABLE menores ${missingPhotoColumns
            .map((column) => `ADD COLUMN ${column} ${definitions[column]} NULL`).join(', ')}`);
    }

    await initializePostalCatalogTable(pool);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS vialidades_cache (
            cve_ent CHAR(2) NOT NULL,
            cve_mun CHAR(3) NOT NULL,
            nombres_json MEDIUMTEXT NOT NULL,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (cve_ent, cve_mun)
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
            medicamento_dosis VARCHAR(100) NULL,
            medicamento_dosis_cantidad DECIMAL(10,3) NULL,
            medicamento_dosis_unidad VARCHAR(20) NULL,
            medicamento_horario VARCHAR(160) NULL,
            medicamento_cantidad VARCHAR(100) NULL,
            medicamento_cantidad_numero DECIMAL(10,3) NULL,
            medicamento_presentacion VARCHAR(30) NULL,
            medicamento_inicio DATE NULL,
            medicamento_fin DATE NULL,
            medicamento_entregado BOOLEAN NOT NULL DEFAULT FALSE,
            dosificador_entregado BOOLEAN NOT NULL DEFAULT FALSE,
            restriccion_alimenticia TEXT NULL,
            restriccion_inicio DATE NULL,
            restriccion_fin DATE NULL,
            motivos_json JSON NOT NULL,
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
        CREATE TABLE IF NOT EXISTS identificaciones_autorizados (
            menor_id BIGINT UNSIGNED NOT NULL,
            persona ENUM('madre', 'padre', 'tercero') NOT NULL,
            contenido MEDIUMBLOB NOT NULL,
            registrado_por INT UNSIGNED NULL,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (menor_id, persona),
            CONSTRAINT identificaciones_menor_fk FOREIGN KEY (menor_id)
                REFERENCES menores(id) ON DELETE CASCADE,
            CONSTRAINT identificaciones_usuario_fk FOREIGN KEY (registrado_por)
                REFERENCES usuarios(id) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
}
