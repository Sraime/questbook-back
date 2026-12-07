import { createInterface } from 'node:readline';

/// Lit une saisie sans l'afficher. `readline` n'offre rien pour cela, d'ou le
/// masquage du flux de sortie pendant la question.
///
/// Encore faut-il un vrai terminal. `npx` lance node a travers un `.cmd` sous
/// Windows, et l'entree cesse alors d'etre un TTY : `isTTY` est indefini, le
/// masquage n'a plus de prise, et il reste a lire des lignes comme elles
/// viennent — d'un `echo |` ou d'un clavier, la difference ne se voit pas
/// d'ici.
///
/// **Ne pas y lire le flux jusqu'a sa fin.** C'est ce que faisait ce script, et
/// une saisie au clavier ne finit jamais : chaque Entree ajoutait une ligne a
/// une attente qui ne se resolvait pas, et l'on croyait le script gele.
export function askHidden(prompt: string): Promise<string> {
  process.stdout.write(prompt);

  return process.stdin.isTTY ? askFromTerminal() : askLine();
}

function askFromTerminal(): Promise<string> {
  return new Promise((resolve, reject) => {
    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });

    // `_writeToOutput` n'est pas dans les types publics de readline, mais c'est
    // le seul point d'accroche pour ne pas faire l'echo de la frappe.
    (rl as unknown as { _writeToOutput: (text: string) => void })._writeToOutput = () => {};

    rl.on('close', () => reject(new Error('Saisie interrompue.')));

    rl.question('', (answer) => {
      process.stdout.write('\n');
      rl.removeAllListeners('close');
      rl.close();
      resolve(answer);
    });
  });
}

/// Une seule interface pour tout le script : deux `createInterface` sur la
/// meme entree se volent les lignes, et la seconde question resterait sans
/// reponse.
let reader: ReturnType<typeof createInterface> | null = null;

/// Les lignes arrivees avant qu'on ne les demande. Un `echo a`nb |` livre les
/// deux d'un coup, souvent avant le premier `askLine`.
const arrived: string[] = [];
const waiting: ((line: string) => void)[] = [];
let inputEnded = false;

function askLine(): Promise<string> {
  if (reader === null) {
    reader = createInterface({ input: process.stdin, terminal: false });

    reader.on('line', (line) => {
      const next = waiting.shift();
      if (next) {
        next(line);
      } else {
        arrived.push(line);
      }
    });

    reader.on('close', () => {
      inputEnded = true;
      // Debloque ce qui attendait encore, plutot que de laisser le script
      // pendre sur une entree fermee.
      for (const resolve of waiting.splice(0)) {
        resolve('');
      }
    });
  }

  const ready = arrived.shift();
  if (ready !== undefined) {
    process.stdout.write('\n');
    return Promise.resolve(ready);
  }

  if (inputEnded) {
    return Promise.reject(
      new Error('Entree trop courte : un mot de passe et sa confirmation sont attendus.'),
    );
  }

  return new Promise((resolve) => {
    waiting.push((line) => {
      process.stdout.write('\n');
      resolve(line);
    });
  });
}

/// A appeler en fin de script : une interface ouverte retient le processus.
export function closePrompt(): void {
  reader?.close();
}
