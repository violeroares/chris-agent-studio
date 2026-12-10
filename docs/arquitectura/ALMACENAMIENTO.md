# Almacenamiento y ubicaciones configurables

Estado: **[PROPUESTA]** — nuevo en la Revisión 2 (requisito de Chris, 2026-12-09). Implementación inicial en R0–R1 (StorageManager y ubicaciones por defecto); migración entre discos antes de la beta.

## 1. Ubicaciones

Cada categoría tiene una ubicación independiente, configurable y potencialmente en otro disco.

| Clave | Contenido | Por defecto | ¿La app puede borrar? | Crítico |
|---|---|---|---|---|
| `data` | `studio.db` (SQLite + WAL), configuración | `%APPDATA%\Chris Agent Studio\data` | No (solo el usuario mediante "Restablecer") | Sí |
| `blobs` | Adjuntos y artefactos por contenido (`<sha256>`) | `<data>\blobs` | Solo blobs **huérfanos** tras período de gracia | Sí |
| `models` | Modelos **administrados por la app** (cuando en el futuro descargue alguno) | `%LOCALAPPDATA%\Chris Agent Studio\models` | Solo los que la app registró como propios, con confirmación | No |
| `externalModels` | Referencias a modelos de motores externos (Ollama, Basalt, etc.) | — (no es carpeta de la app) | **Nunca**; ni mover ni borrar | — |
| `cache` | Catálogos, miniaturas, tokenizers descargados | `%LOCALAPPDATA%\Chris Agent Studio\cache` | Sí, libremente | No |
| `logs` | Logs por proceso, rotados | `%LOCALAPPDATA%\Chris Agent Studio\logs` | Sí, por antigüedad/tamaño | No |
| `temp` | Salidas largas de comandos, archivos intermedios | `%LOCALAPPDATA%\Chris Agent Studio\temp` | Sí, al terminar el Run o al arrancar | No |
| `backups` | Copias de la base y exportaciones | `%APPDATA%\Chris Agent Studio\backups` | Solo por rotación configurada | Sí |
| `worktrees` | Git worktrees por hilo | `%LOCALAPPDATA%\Chris Agent Studio\worktrees` | Solo los de hilos cerrados **sin cambios sin fusionar** | Sí (si tienen cambios) |
| `checkpoints` | Instantáneas de archivos antes de cambios del agente | `%LOCALAPPDATA%\Chris Agent Studio\checkpoints` | Por política de retención; nunca el último de cada hilo abierto | Sí |
| `engines` | Binarios de motores administrados que el usuario indicó copiar (opcional) | `%LOCALAPPDATA%\Chris Agent Studio\engines` | Solo con confirmación | No |

Reglas:
- Las rutas se guardan en `storage_locations` (tabla en `data`) y un pequeño archivo `locations.json` junto al ejecutable de datos por defecto (`%APPDATA%\Chris Agent Studio\locations.json`) para poder encontrar `data` si se movió.
- Ninguna ubicación puede estar dentro de otra de forma que la limpieza de una afecte a la otra (validación al configurar).
- Ubicaciones en unidades de red o extraíbles: permitidas para `backups`; desaconsejadas (aviso) para `data` por el modo WAL de SQLite.

## 2. Contrato

```ts
export type StorageKey = 'data' | 'blobs' | 'models' | 'cache' | 'logs' | 'temp' | 'backups' | 'worktrees' | 'checkpoints' | 'engines';
export interface StorageManager {
  resolve(key: StorageKey): string;
  usage(key?: StorageKey): Promise<StorageUsage[]>;          // tamaño usado, espacio libre de la unidad
  checkFree(key: StorageKey, bytesNeeded: number): Promise<'ok' | 'low' | 'insufficient'>;
  planRelocation(key: StorageKey, target: string): Promise<RelocationPlan>; // validación previa
  relocate(plan: RelocationPlan, signal: AbortSignal, onProgress: (p: Progress) => void): Promise<void>;
  cleanup(selection: CleanupSelection): Promise<CleanupReport>;           // solo categorías y elementos borrables
}
```

Vive en `@cas/persistence` (módulo `storage/`), usado por el Core Host.

## 3. Validación de espacio

- Antes de operaciones grandes (adjuntos, backups, worktrees, checkpoints, migraciones): `checkFree` con margen (por defecto: tamaño estimado × 1,2 + 2 GB).
- Monitor periódico: aviso al 90 % de la unidad o < 5 GB libres; bajo 2 GB libres en la unidad de `data` se pausan escrituras grandes y se muestra una acción para liberar espacio.
- Compilación y desarrollo: ver ENTORNO-DESARROLLO.md (presupuesto de disco del equipo de Chris).

## 4. Migración segura de una ubicación

Procedimiento (por categoría):

1. **Plan**: validar destino (existe o se puede crear, permisos de escritura, no anidado, sistema de archivos local para `data`, espacio libre ≥ tamaño × 1,2).
2. **Quiesce**: para `data`, pausar Runs nuevos, esperar o cancelar los activos con confirmación, hacer `wal_checkpoint(TRUNCATE)`.
3. **Copiar** al destino en una carpeta temporal (`.cas-migrating`), con verificación por hash (SHA-256) archivo a archivo; para SQLite se usa la API de backup en lugar de copiar archivos.
4. **Verificar**: `integrity_check` de la base copiada; recuento y hashes de blobs.
5. **Conmutar**: escribir la nueva ruta en `locations.json` de forma atómica (temporal + `rename`) y en `storage_locations`; renombrar `.cas-migrating` a definitivo.
6. **Retener el origen** como `…\.cas-old-<fecha>` hasta que el usuario confirme que todo funciona (o 7 días). Nunca se borra automáticamente sin confirmación.
7. **Recuperación ante fallo**: el estado de la migración se guarda en `locations.json` (`migration: {key, from, to, phase}`). Al arrancar, si hay una migración a medias: si no se conmutó, se descarta el destino parcial y se sigue con el origen; si se conmutó pero falta verificar, se reverifica y, si falla, se vuelve al origen.

`models` externos: **nunca** se mueven; la app solo actualiza su referencia si el usuario indica una nueva ruta.

## 5. Limpieza selectiva

- Pantalla "Almacenamiento": uso por categoría y por proyecto; acciones por categoría.
- Borrables sin riesgo: `cache`, `temp`, `logs` antiguos.
- Con confirmación y vista previa de lo que se borrará: checkpoints viejos, backups fuera de rotación, worktrees de hilos cerrados sin cambios pendientes, blobs huérfanos.
- **Nunca** borrables por limpieza: base de datos, blobs referenciados, archivos de carpetas de proyecto del usuario, modelos externos.
- Cada limpieza se registra en auditoría con lista de elementos.

## 6. Relación con otros documentos

- Esquema: MODELO-DATOS.md (`storage_locations`, `checkpoints`, `artifacts`).
- Seguridad: las ubicaciones internas están en la lista de exclusión de herramientas (SEGURIDAD.md §5).
- Distribución: la desinstalación pregunta si conservar `data`, `blobs`, `backups`, `worktrees` y `checkpoints` (DISTRIBUCION-WINDOWS.md).
