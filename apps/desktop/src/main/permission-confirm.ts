/** Text of the native dialog that confirms a change widening what agents may do. */
export const PERMISSION_CONFIRM_TEXT = {
  es: {
    title: 'Ampliar permisos',
    message: '¿Permitir que los agentes hagan más sin preguntarte?',
    allow: 'Ampliar permisos',
    cancel: 'Cancelar',
    scopes: { global: 'Toda la aplicación', project: 'Proyecto', agent: 'Agente' } as Record<string, string>,
    changes: {
      'mode:acceptEdits': 'Modo «Aceptar ediciones»: además de leer, crear y editar archivos sin preguntar.',
      'mode:bypass': 'Modo «Acceso completo»: no se te preguntará nada. Los agentes editarán, borrarán, instalarán y ejecutarán cualquier comando por su cuenta, incluido publicar fuera de este equipo. Solo se detienen por tus reglas y ante el borrado de rutas críticas.',
      'mode:inherit': 'El modo pasa a heredarse del nivel superior.',
    } as Record<string, string>,
    allow_rule: 'Permitir sin preguntar: ',
    removed_rule: 'Quitar la restricción: ',
    other: 'Se retira o relaja una restricción configurada.',
    warning: 'Los comandos se ejecutan con tus permisos de Windows y pueden acceder a cualquier archivo y a la red: la carpeta del proyecto no los aísla. Puedes volver a un modo más estricto en cualquier momento.',
  },
  en: {
    title: 'Widen permissions',
    message: 'Allow agents to do more without asking you?',
    allow: 'Widen permissions',
    cancel: 'Cancel',
    scopes: { global: 'Whole application', project: 'Project', agent: 'Agent' } as Record<string, string>,
    changes: {
      'mode:acceptEdits': '“Accept edits” mode: besides reading, create and edit files without asking.',
      'mode:bypass': '“Full access” mode: you will not be asked anything. Agents will edit, delete, install and run any command on their own, including publishing outside this computer. Only your rules and the removal of critical paths stop them.',
      'mode:inherit': 'The mode is now inherited from the level above.',
    } as Record<string, string>,
    allow_rule: 'Allow without asking: ',
    removed_rule: 'Remove the restriction: ',
    other: 'A configured restriction is removed or relaxed.',
    warning: 'Commands run with your Windows permissions and can reach any file and the network: the project folder does not isolate them. You can return to a stricter mode at any time.',
  },
} as const;

/** What writing into the folder will mean under the permissions in force. */
const WRITES = {
  es: {
    allow: 'Con los permisos actuales, las escrituras en esta carpeta se harán sin preguntar, salvo en archivos sensibles (en Acceso completo, también en ellos).',
    ask: 'Cada escritura seguirá pidiendo tu aprobación, salvo las reglas que crees tú.',
    deny: 'La escritura sigue denegada por la configuración de permisos hasta que la cambies.',
  },
  en: {
    allow: 'Under the current permissions, writes in this folder happen without asking, except for sensitive files (with full access, those too).',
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
        'El modo de permisos decide cuándo se te pregunta: «Manual» lee sin preguntar y pide aprobación para editar y para los comandos que no son consultas; «Aceptar ediciones» además edita; «Acceso completo» no pregunta nada.',
        'Con tus reglas puedes denegar o pedir confirmación para lo que quieras, también en Acceso completo. Este además se detiene ante el borrado de una unidad, de tu perfil o de la carpeta de trabajo entera; es una ayuda contra errores, no una garantía.',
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
        'The permission mode decides when you are asked: “Manual” reads without asking and asks to edit and to run anything but queries; “Accept edits” also edits; “Full access” asks nothing.',
        'Your rules can deny, or ask before, whatever you choose, with full access too. That mode also stops before removing a drive, your profile or the whole working folder; it is an aid against mistakes, not a guarantee.',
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
  const describe = (change: string): string => {
    const [kind, ...rest] = change.split(':');
    const rule = rest.join(':').slice(0, 200);
    if (kind === 'allow') return `${text.allow_rule}${rule}`;
    if (kind === 'ask-removed' || kind === 'deny-removed') return `${text.removed_rule}${rule}`;
    return text.changes[change] ?? text.other;
  };
  const lines = [...new Set(changes.map(describe))];
  return `${where}\n\n${lines.map((line) => `• ${line}`).join('\n')}\n\n${text.warning}`;
}
