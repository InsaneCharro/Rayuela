# UserBase — CRUD con Node.js y MySQL

Aplicación web para administrar usuarios mediante un CRUD completo. Incluye registro, inicio de sesión, contraseñas cifradas y un panel adaptable con barra lateral retráctil.

## Tecnologías

- Node.js y Express
- MySQL 9
- EJS y Bootstrap 5
- bcryptjs para el cifrado de contraseñas
- Docker Compose

## Funcionalidades

- Registro e inicio de sesión.
- Listado de usuarios.
- Alta, edición y eliminación de usuarios.
- Validación de formularios y correos únicos.
- Rutas administrativas protegidas por sesión.
- Barra lateral retráctil y navegación adaptable a móviles.

## Ejecución con Docker

1. Copia el archivo de variables de entorno:

   ```bash
   cp .env.example .env
   ```

2. Define contraseñas seguras en `.env`.

3. Construye e inicia los servicios:

   ```bash
   docker compose up -d --build
   ```

4. Abre `http://localhost:3000`.

MySQL queda disponible en el puerto local `3308` y la aplicación en el puerto `3000`.

## Ejecución sin Docker

Requiere una instancia de MySQL disponible y las variables `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_PORT` y `DB_NAME` configuradas en `.env`.

```bash
npm install
npm start
```

La tabla `usuarios` se crea automáticamente al iniciar la aplicación.

## Seguridad

- Las contraseñas se almacenan mediante hashes bcrypt.
- Las credenciales y secretos se cargan desde variables de entorno.
- El archivo `.env` está excluido del repositorio.
- Para producción se debe usar un almacén persistente de sesiones y HTTPS.
