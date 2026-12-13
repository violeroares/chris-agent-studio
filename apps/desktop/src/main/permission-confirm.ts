/** Text of the native dialog that confirms a change widening what agents may do. */
export const PERMISSION_CONFIRM_TEXT = {
  es: {
    title: 'Ampliar permisos',
    message: '¿Permitir que los agentes hagan más sin preguntarte?',
    allow: 'Ampliar permisos',
    cancel: 'Cancelar',
    scopes: { global: 'Toda la aplicación', project: 'Proyecto', agent: 'Agente' } as Record<string, string>,
    changes: {
      'mode:develop': 'Modo Desarrollo: leer y editar en las carpetas concedidas, y comandos de solo lectura dentro de ellas, sin preguntar.',
      'mode:full': 'Modo Acceso completo: además, ejecutar cualquier comando no destructivo sin preguntar.',
      'mode:inherit': 'El modo pasa a heredarse del nivel superior.',
      'read:allow': 'Leer archivos sin preguntar.',
      'write:allow': 'Crear y modificar archivos sin preguntar.',
      'command_read:allow': 'Ejecutar comandos de solo lectura sin preguntar.',
      'command:allow': 'Ejecutar comandos que modifican sin preguntar.',
    } as Record<string, string>,
    other: 'Se retira o relaja una restricción configurada.',
    warning: 'Los comandos se ejecutan con tus permisos de Windows y pueden acceder a cualquier archivo y a la red: la carpeta del proyecto no los aísla. Los archivos sensibles y los comandos destructivos siguen pidiendo aprobación.',
  },
  en: {
    title: 'Widen permissions',
    message: 'Allow agents to do more without asking you?',
    allow: 'Widen permissions',
    cancel: 'Cancel',
    scopes: { global: 'Whole application', project: 'Project', agent: 'Agent' } as Record<string, string>,
    changes: {
      'mode:develop': 'Development mode: read and edit in granted folders, and read-only commands inside them, without asking.',
      'mode:full': 'Full access mode: also run any non-destructive command without asking.',
      'mode:inherit': 'The mode is now inherited from the level above.',
      'read:allow': 'Read files without asking.',
      'write:allow': 'Create and modify files without asking.',
      'command_read:allow': 'Run read-only commands without asking.',
      'command:allow': 'Run commands that modify without asking.',
    } as Record<string, string>,
    other: 'A configured restriction is removed or relaxed.',
    warning: 'Commands run with your Windows permissions and can reach any file and the network: the project folder does not isolate them. Sensitive files and destructive commands still ask.',
  },
} as const;

/** What writing into the folder will mean under the permissions in force. */
const WRITES = {
  es: {
    allow: 'Con los permisos actuales, las escrituras en esta carpeta se harán sin preguntar, salvo en archivos sensibles.',
    ask: 'Cada escritura seguirá pidiendo tu aprobación, salvo las reglas que crees tú.',
    deny: 'La escritura sigue denegada por la configuración de permisos hasta que la cambies.',
  },
  en: {
    allow: 'Under the current permissions, writes in this folder happen without asking, except for sensitive files.',
    ask: 'Each write will still ask for your approval, except for rules you create.',
    deny: 'Writing stays denied by the permission settings until you change them.',
  },
} as const;

const writesText = (lang: 'es' | 'en', writes: string): string => WRITES[lang][writes === 'allow' || writes === 'deny' ? writes : 'ask'];

export const WRITE_CONFIRM_TEXT = {
  es: {
    title: 'Permitir escritura',
    message: '¿Permitir que los agentes escriban en esta carpeta?',
    detail: (project: string, folder: string, writes: string): string =>
      `Proyecto: ${project}\nCarpeta: ${folder}\n\n${writesText('es', writes)} Los agentes podrán crear, modificar y reemplazar archivos de esta carpeta.`,
    allow: 'Permitir escritura',
    cancel: 'Cancelar',
  },
  en: {
    title: 'Allow writing',
    message: 'Allow agents to write in this folder?',
    detail: (project: string, folder: string, writes: string): string =>
      `Project: ${project}\nFolder: ${folder}\n\n${writesText('en', writes)} Agents will be able to create, modify and replace files in this folder.`,
    allow: 'Allow writing',
    cancel: 'Cancel',
  },
} as const;

export function permissionConfirmDetail(
  text: (typeof PERMISSION_CONFIRM_TEXT)['es' | 'en'],
  scope: string,
  name: string,
  changes: readonly string[],
): string {
  const where = `${text.scopes[scope] ?? scope}${name === '' ? '' : `: ${name}`}`;
  const lines = [...new Set(changes.map((change) => text.changes[change] ?? text.other))];
  return `${where}\n\n${lines.map((line) => `• ${line}`).join('\n')}\n\n${text.warning}`;
}
