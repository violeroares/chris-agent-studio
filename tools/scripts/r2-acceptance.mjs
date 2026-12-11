/**
 * Manual acceptance of R2 (docs/desarrollo/R2-ACEPTACION.md).
 *
 *   node tools/scripts/r2-acceptance.mjs          opens the build
 *   node tools/scripts/r2-acceptance.mjs --load   opens it and sends the long conversation
 *                                                 into the conversation left on screen
 *   --blocks N   number of long messages (default 40, ~780,000 characters)
 *   --exit       no prompt: send at once and close the app when done
 *
 * Always uses its own profile (.acceptance/profile, or CAS_ACCEPTANCE_PROFILE),
 * never the one of the installed application. Run `pnpm build` first.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const entry = join(root, 'apps/desktop/out/main/index.js');
const profile = resolve(process.env['CAS_ACCEPTANCE_PROFILE'] ?? join(root, '.acceptance/profile'));

/** A message admits 20,000 characters (chatSendParamsSchema). */
const BLOCK_CHARS = 19_500;

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index === -1 ? fallback : Number(args[index + 1]);
};

const FIRST_MESSAGE = [
  'Antes de empezar, anota estos datos del proyecto, porque te los voy a preguntar al final:',
  '- El código maestro es ZAFIRO-7391.',
  '- Decidimos guardar los datos en SQLite.',
  '- Restricción: nunca se publica una versión un viernes.',
  'Responde solo «Anotado».',
].join('\n');

const SUBJECTS = [
  'El equipo de soporte',
  'La oficina de Rosario',
  'El área de compras',
  'El turno nocturno',
  'La cooperativa',
  'El depósito central',
];
const ACTIONS = [
  'revisó con atención',
  'documentó sin apuro',
  'comparó varias veces',
  'reorganizó por completo',
  'presentó ante la comisión',
  'dejó pendiente',
];
const OBJECTS = [
  'el calendario de entregas',
  'la planilla de inventario',
  'el protocolo de atención',
  'las observaciones de los clientes',
  'el plan de mantenimiento',
  'los registros del trimestre',
];
const ENDINGS = [
  'antes de la reunión semanal',
  'mientras seguía lloviendo',
  'sin encontrar mayores diferencias',
  'con la ayuda de dos voluntarios',
  'para evitar demoras el mes próximo',
  'a pedido de la dirección',
];

/** Deterministic filler prose: every run sends exactly the same text. */
function block(number, total) {
  let text = `Informe ${number} de ${total}. Léelo y responde solo «Recibido ${number}».\n\n`;
  for (let line = 0; ; line += 1) {
    const seed = number * 31 + line * 7;
    const sentence = `${SUBJECTS[seed % 6]} ${ACTIONS[(seed + line) % 6]} ${OBJECTS[(seed * 5 + number) % 6]} ${ENDINGS[(seed + number * line) % 6]}. `;
    if (text.length + sentence.length > BLOCK_CHARS) return text.trimEnd();
    text += sentence;
  }
}

async function load() {
  const total = option('--blocks', 40);
  const { _electron } = createRequire(join(root, 'package.json'))('@playwright/test');
  const app = await _electron.launch({ args: [entry, `--user-data-dir=${profile}`] });
  const page = await app.firstWindow();
  await page
    .locator('[data-testid="status"][data-status="ready"]')
    .waitFor({ state: 'attached', timeout: 60_000 });
  if (!args.includes('--exit')) {
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    await prompt.question(
      'Deja en pantalla la conversación nueva donde quieres la carga, con el modelo elegido, y pulsa Enter aquí. ',
    );
    prompt.close();
  }
  const input = page.getByTestId('cmp-input');
  const stop = page.getByTestId('cmp-stop');
  const messages = [FIRST_MESSAGE, ...Array.from({ length: total }, (_, index) => block(index + 1, total))];
  let sent = 0;
  for (const [index, text] of messages.entries()) {
    await input.fill(text);
    try {
      await page.locator('[data-testid="cmp-send"]:enabled').click({ timeout: 30_000 });
    } catch {
      throw new Error('No se puede enviar: elige un modelo en el composer y vuelve a ejecutar.');
    }
    await stop.waitFor({ state: 'visible', timeout: 3_000 }).catch(() => {});
    // Prefill of a very long context, or a compaction, can take minutes.
    await stop.waitFor({ state: 'detached', timeout: 30 * 60_000 });
    if (await page.getByTestId('chat-error').isVisible()) {
      throw new Error(
        `La app informó un error en el mensaje ${index + 1}: ${await page.getByTestId('chat-error').innerText()}`,
      );
    }
    sent += text.length;
    console.log(
      `Mensaje ${index + 1}/${messages.length} respondido · ${sent.toLocaleString('es-AR')} caracteres enviados`,
    );
  }
  console.log('Conversación completa. Sigue con docs/desarrollo/R2-ACEPTACION.md.');
  if (args.includes('--exit')) {
    await app.close();
  } else {
    console.log('Cierra la ventana de la app para terminar.');
    await app.waitForEvent('close', { timeout: 0 });
  }
}

function open() {
  const electron = createRequire(join(root, 'apps/desktop/package.json'))('electron');
  const env = { ...process.env };
  delete env['ELECTRON_RUN_AS_NODE'];
  spawn(electron, [entry, `--user-data-dir=${profile}`], { stdio: 'inherit', env }).on('exit', (code) => {
    process.exitCode = code ?? 0;
  });
}

if (!existsSync(entry)) {
  console.error('Falta la compilación. Ejecuta: corepack pnpm build');
  process.exit(1);
}
mkdirSync(profile, { recursive: true });
console.log(`Perfil de aceptación: ${profile}`);
if (args.includes('--load')) {
  await load().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
} else {
  open();
}
