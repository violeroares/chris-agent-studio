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

/** Workspace trust (ADR-104). The guide is part of the app: nothing is read from disk or network. */
export const TRUST_CONFIRM_TEXT = {
  es: {
    title: 'Confianza en el espacio de trabajo',
    message: '¿Confiar en este espacio de trabajo?',
    detail: (folder: string): string =>
      `CAS puede leer, escribir y ejecutar archivos en esta carpeta. Solo continúa si confías en este espacio de trabajo.\n\n${folder}\n\nLa terminal se ejecuta con los permisos de tu usuario de Windows y sin sandbox: un comando puede llegar fuera de esta carpeta.`,
    allow: 'Confiar en el espacio de trabajo',
    cancel: 'Cancelar',
    guide: {
      label: 'Guía de seguridad de CAS',
      title: 'Guía de seguridad de CAS',
      back: 'Volver',
      body: [
        'Confiar en una carpeta permite a los agentes del proyecto trabajar en ella. Sin confianza, ninguna herramienta la lee, la cambia ni ejecuta comandos en ella.',
        'El modo de permisos decide cuándo se te pregunta: «Preguntar» pide aprobación para cada operación; «Desarrollo» lee y edita sin preguntar y pide aprobación para los comandos que modifican; «Acceso completo» ejecuta el trabajo normal sin preguntar.',
        'En todos los modos se sigue preguntando antes de borrar, publicar fuera de este equipo o tocar archivos sensibles, y cuando no se sabe si una operación interrumpida llegó a hacerse. La detección de comandos peligrosos es una ayuda, no una garantía.',
        'La terminal no está aislada: usa tus permisos de usuario y la red. La carpeta de trabajo no es un límite para ella.',
        'Los archivos de un proyecto pueden contener instrucciones engañosas. Confía solo en carpetas cuyo contenido conoces.',
        'Puedes retirar la confianza en cualquier momento desde Proyectos.',
      ].join('\n\n'),
    },
  },
  en: {
    title: 'Workspace trust',
    message: 'Trust this workspace?',
    detail: (folder: string): string =>
      `CAS can read, write and run files in this folder. Only continue if you trust this workspace.\n\n${folder}\n\nThe terminal runs with your Windows user's permissions and without a sandbox: a command can reach outside this folder.`,
    allow: 'Trust workspace',
    cancel: 'Cancel',
    guide: {
      label: 'CAS security guide',
      title: 'CAS security guide',
      back: 'Back',
      body: [
        'Trusting a folder lets the agents of the project work in it. Without trust, no tool reads it, changes it or runs commands in it.',
        'The permission mode decides when you are asked: “Ask” asks for every operation; “Development” reads and edits without asking and asks for commands that modify; “Full access” runs ordinary work without asking.',
        'In every mode you are still asked before deleting, publishing outside this computer or touching sensitive files, and when it is not known whether an interrupted operation happened. Spotting dangerous commands is an aid, not a guarantee.',
        'The terminal is not isolated: it uses your user permissions and the network. The working folder is not a boundary for it.',
        'Files in a project may hold misleading instructions. Trust only folders whose content you know.',
        'You can withdraw trust at any time from Projects.',
      ].join('\n\n'),
    },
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
