/*
  De una palabra conjugada, las formas de diccionario que podría ser.

  zams (28 nov 2026): al juntar a mano trozos como 上が + って, la tarjeta decía «Jiten no
  tiene esta palabra». Es verdad: ni Jiten ni JMdict guardan 上がって, guardan 上がる. Los
  diccionarios buscan la forma exacta, así que hay que quitarle la conjugación antes.

  Esto es lo que hace Yomitan: reglas de final de palabra que se aplican una tras otra
  (食べなかった → 食べない → 食べる), y cada regla dice qué tiene que ser lo que entra y qué
  sale, para no encadenar cosas que no casan. Aquí no se decide cuál es la buena: se dan
  todas las candidatas, de la más probable a la menos, y `lookupWord` se queda con la primera
  que algún diccionario tenga. Una candidata inventada (上がう) no hace daño: no se encuentra.
*/

/** Qué es una forma: lo que pide una regla para aplicarse y lo que deja. */
type Tipo =
  | 'v1' // ichidan: 食べる
  | 'v5' // godan: 上がる, 書く
  | 'vs' // する
  | 'vk' // 来る
  | 'adj-i' // 高い, y también 食べない / 食べたい
  | 'te' // forma -te
  | 'ta' // pasado
  | 'masu'; // forma -masu

const DE_DICCIONARIO: Tipo[] = ['v1', 'v5', 'vs', 'vk', 'adj-i'];

interface Regla {
  /** Final de la forma conjugada. */
  de: string;
  /** Por qué se cambia. */
  a: string;
  /** Lo que tiene que ser la forma conjugada (si la palabra es la de partida, vale cualquiera). */
  entra: Tipo[];
  /** Lo que es lo que sale. `null`: no se sabe, puede ser cualquier cosa (como la palabra de partida). */
  sale: Tipo[] | null;
  /** Nombre del cambio, para la tarjeta. */
  nombre: string;
}

const REGLAS: Regla[] = [];
function r(nombre: string, entra: Tipo[], sale: Tipo[] | null, pares: [string, string][]) {
  for (const [de, a] of pares) REGLAS.push({ de, a, entra, sale, nombre });
}

/*
  Las formas -te y de pasado son las mismas con て→た y で→だ, así que se escriben una vez.
  Dentro de cada grupo van primero las más frecuentes: con って, un る (上がる, 帰る) es
  bastante más común que un う o un つ.
*/
function teYPasado(conTe: [string, string][], sale: Tipo[]) {
  r('forma -te', ['te'], sale, conTe);
  r('pasado', ['ta'], sale, conTe.map(([de, a]) => [de.replace(/て$/, 'た').replace(/で$/, 'だ'), a]));
}
teYPasado([['って', 'る'], ['って', 'う'], ['って', 'つ'], ['いて', 'く'], ['いで', 'ぐ'], ['して', 'す'],
  ['んで', 'む'], ['んで', 'ぶ'], ['んで', 'ぬ'], ['いって', 'いく'], ['行って', '行く']], ['v5']);
teYPasado([['て', 'る']], ['v1']);
teYPasado([['して', 'する']], ['vs']);
teYPasado([['きて', 'くる'], ['来て', '来る']], ['vk']);
r('forma -te', ['te'], ['adj-i'], [['くて', 'い']]);
r('pasado', ['ta'], ['adj-i'], [['かった', 'い']]);

// Negativo: 食べない es un adjetivo -i, así que 食べなかった sale encadenando con el pasado.
r('negativo', ['adj-i'], ['v1'], [['ない', 'る']]);
r('negativo', ['adj-i'], ['v5'], [['らない', 'る'], ['わない', 'う'], ['かない', 'く'], ['がない', 'ぐ'], ['さない', 'す'],
  ['たない', 'つ'], ['まない', 'む'], ['ばない', 'ぶ'], ['なない', 'ぬ']]);
r('negativo', ['adj-i'], ['vs'], [['しない', 'する']]);
r('negativo', ['adj-i'], ['vk'], [['こない', 'くる'], ['来ない', '来る']]);
r('negativo', ['adj-i'], ['adj-i'], [['くない', 'い']]);
r('negativo', [], ['v1'], [['ず', 'る'], ['ずに', 'る']]);
r('negativo', [], ['v5'], [['らず', 'る'], ['わず', 'う'], ['かず', 'く'], ['がず', 'ぐ'], ['さず', 'す'], ['たず', 'つ'], ['まず', 'む'], ['ばず', 'ぶ'],
  ['らずに', 'る'], ['わずに', 'う'], ['かずに', 'く'], ['がずに', 'ぐ'], ['さずに', 'す'], ['たずに', 'つ'], ['まずに', 'む'], ['ばずに', 'ぶ']]);

// Cortés: ます y lo que cuelga de él.
r('cortés', ['masu'], ['v1'], [['ます', 'る']]);
r('cortés', ['masu'], ['v5'], [['ります', 'る'], ['います', 'う'], ['きます', 'く'], ['ぎます', 'ぐ'], ['します', 'す'], ['ちます', 'つ'],
  ['みます', 'む'], ['びます', 'ぶ'], ['にます', 'ぬ']]);
r('cortés', ['masu'], ['vs'], [['します', 'する']]);
r('cortés', ['masu'], ['vk'], [['きます', 'くる'], ['来ます', '来る']]);
r('pasado', ['ta'], ['masu'], [['ました', 'ます']]);
r('negativo', [], ['masu'], [['ませんでした', 'ます'], ['ません', 'ます']]);
r('volitivo', [], ['masu'], [['ましょう', 'ます']]);
r('forma -te', ['te'], ['masu'], [['まして', 'ます']]);

// Formas que se siguen conjugando como un verbo ichidan o godan.
r('progresivo', ['v1'], ['te'], [['ている', 'て'], ['てる', 'て'], ['でいる', 'で'], ['でる', 'で']]);
r('completivo', ['v5'], ['te'], [['てしまう', 'て'], ['でしまう', 'で'], ['ちゃう', 'て'], ['じゃう', 'で']]);
r('preparativo', ['v5'], ['te'], [['ておく', 'て'], ['でおく', 'で'], ['とく', 'て'], ['どく', 'で']]);
r('pasiva/potencial', ['v1'], ['v1'], [['られる', 'る']]);
r('pasiva', ['v1'], ['v5'], [['られる', 'る'], ['われる', 'う'], ['かれる', 'く'], ['がれる', 'ぐ'], ['される', 'す'], ['たれる', 'つ'],
  ['まれる', 'む'], ['ばれる', 'ぶ'], ['なれる', 'ぬ']]);
r('pasiva', ['v1'], ['vs'], [['される', 'する']]);
r('causativa', ['v1'], ['v1'], [['させる', 'る']]);
r('causativa', ['v1'], ['v5'], [['らせる', 'る'], ['わせる', 'う'], ['かせる', 'く'], ['がせる', 'ぐ'], ['させる', 'す'], ['たせる', 'つ'],
  ['ませる', 'む'], ['ばせる', 'ぶ'], ['なせる', 'ぬ']]);
r('causativa', ['v1'], ['vs'], [['させる', 'する']]);
r('potencial', ['v1'], ['v5'], [['れる', 'る'], ['える', 'う'], ['ける', 'く'], ['げる', 'ぐ'], ['せる', 'す'], ['てる', 'つ'],
  ['める', 'む'], ['べる', 'ぶ'], ['ねる', 'ぬ']]);
r('potencial', ['v1'], ['vs'], [['できる', 'する']]);
r('potencial', ['v1'], ['vk'], [['こられる', 'くる'], ['来られる', '来る'], ['これる', 'くる'], ['来れる', '来る']]);

// Querer: 食べたい es un adjetivo -i.
r('deseo', ['adj-i'], ['v1'], [['たい', 'る']]);
r('deseo', ['adj-i'], ['v5'], [['りたい', 'る'], ['いたい', 'う'], ['きたい', 'く'], ['ぎたい', 'ぐ'], ['したい', 'す'], ['ちたい', 'つ'],
  ['みたい', 'む'], ['びたい', 'ぶ'], ['にたい', 'ぬ']]);
r('deseo', ['adj-i'], ['vs'], [['したい', 'する']]);
r('deseo', ['adj-i'], ['vk'], [['きたい', 'くる'], ['来たい', '来る']]);

// Volitivo, condicional e imperativo.
r('volitivo', [], ['v1'], [['よう', 'る']]);
r('volitivo', [], ['v5'], [['ろう', 'る'], ['おう', 'う'], ['こう', 'く'], ['ごう', 'ぐ'], ['そう', 'す'], ['とう', 'つ'], ['もう', 'む'], ['ぼう', 'ぶ'], ['のう', 'ぬ']]);
r('volitivo', [], ['vs'], [['しよう', 'する']]);
r('volitivo', [], ['vk'], [['こよう', 'くる'], ['来よう', '来る']]);
r('condicional', [], ['v1'], [['れば', 'る']]);
r('condicional', [], ['v5'], [['れば', 'る'], ['えば', 'う'], ['けば', 'く'], ['げば', 'ぐ'], ['せば', 'す'], ['てば', 'つ'], ['めば', 'む'], ['べば', 'ぶ'], ['ねば', 'ぬ']]);
r('condicional', [], ['vs'], [['すれば', 'する']]);
r('condicional', [], ['vk'], [['くれば', 'くる'], ['来れば', '来る']]);
r('condicional', [], ['adj-i'], [['ければ', 'い']]);
r('condicional', [], ['ta'], [['たら', 'た'], ['だら', 'だ']]);
r('alternativo', [], ['ta'], [['たり', 'た'], ['だり', 'だ']]);
r('imperativo', [], ['v1'], [['ろ', 'る'], ['よ', 'る']]);
r('imperativo', [], ['v5'], [['れ', 'る'], ['え', 'う'], ['け', 'く'], ['げ', 'ぐ'], ['せ', 'す'], ['て', 'つ'], ['め', 'む'], ['べ', 'ぶ'], ['ね', 'ぬ']]);
r('imperativo', [], ['vs'], [['しろ', 'する'], ['せよ', 'する']]);
r('imperativo', [], ['vk'], [['こい', 'くる'], ['来い', '来る']]);

// Adjetivos -i fuera de la tabla del verbo.
r('adverbio', [], ['adj-i'], [['く', 'い']]);
r('sustantivo', [], ['adj-i'], [['さ', 'い']]);
r('apariencia', [], ['adj-i'], [['そう', 'い']]);

/*
  Habla de la calle (zams, 28 nov 2026: わかんねぇな seguía sin definición).

  En los diálogos de las novelas la conjugación viene contraída y con partícula al final:
  わかんねぇな = わからない + な. Se deshace en tres pasos que se encadenan solos:
  わかんねぇな → わかんねぇ (partícula) → わかんない (ねぇ = ない) → わかる (ん = ら).

  La partícula final solo se quita de la palabra tal como llegó, y lo que queda puede ser
  cualquier cosa: por eso `sale` es `null` y siguen valiendo todas las reglas.
*/
r('partícula final', [], null, [['かな', ''], ['よね', ''], ['なあ', ''], ['なぁ', ''], ['なー', ''], ['っす', ''],
  ['な', ''], ['よ', ''], ['ね', ''], ['ぞ', ''], ['ぜ', ''], ['さ', ''], ['わ', ''], ['か', '']]);
r('negativo coloquial', [], ['adj-i'], [['ねぇ', 'ない'], ['ねえ', 'ない'], ['ねー', 'ない'], ['ねェ', 'ない'], ['ねエ', 'ない'],
  ['ないっ', 'ない'], ['ん', 'ない']]);
// ら → ん delante de な: わからない → わかんない, 知らない → 知んない.
r('negativo', ['adj-i'], ['v5'], [['んない', 'る']]);
r('negativo', ['adj-i'], ['v1'], [['んない', 'る']]);
r('completivo', ['v5'], ['te'], [['ちまう', 'て'], ['じまう', 'で']]);
// Adjetivos -i dichos a lo bruto: すげぇ = すごい, うめぇ = うまい, ねぇ ya está arriba.
r('coloquial', [], ['adj-i'], [['げぇ', 'ごい'], ['めぇ', 'まい'], ['てぇ', 'たい'], ['せぇ', 'さい'], ['けぇ', 'かい'], ['れぇ', 'らい'], ['ぇ', 'い']]);

/*
  El final más largo que casa es el más fiable: en 買わない, わない (godan) dice más que ない
  (ichidan), y en 高かった, かった (adjetivo) más que った. Se ordena una vez; a igual largo
  se queda el orden de arriba.
*/
REGLAS.sort((a, b) => b.de.length - a.de.length);

export interface FormaBase {
  /** La forma de diccionario candidata. */
  palabra: string;
  /** Los cambios deshechos, del de fuera al de dentro: ['pasado', 'negativo'] para 食べなかった. */
  cambios: string[];
}

const MAX_PASOS = 5;

/**
 * Formas de diccionario de las que `palabra` podría ser una conjugación, de la más probable a
 * la menos: primero las que piden menos pasos, y dentro de eso en el orden de las reglas.
 * No incluye la propia palabra.
 */
export function formasBase(palabra: string, max = 8): FormaBase[] {
  const inicial = (palabra || '').trim();
  if (!inicial) return [];
  const salida: FormaBase[] = [];
  const vistas = new Set<string>([inicial]);
  const yaPasadas = new Set<string>();
  let nivel: { palabra: string; tipos: Tipo[] | null; cambios: string[] }[] = [{ palabra: inicial, tipos: null, cambios: [] }];

  for (let paso = 0; paso < MAX_PASOS && nivel.length > 0; paso += 1) {
    const siguiente: typeof nivel = [];
    for (const actual of nivel) {
      for (const regla of REGLAS) {
        if (!actual.palabra.endsWith(regla.de)) continue;
        // La palabra de partida puede ser cualquier cosa; lo que sale de una regla, solo lo que dijo.
        if (actual.tipos && !regla.entra.some(tipo => actual.tipos!.includes(tipo))) continue;
        const raiz = actual.palabra.slice(0, actual.palabra.length - regla.de.length);
        const nueva = raiz + regla.a;
        // Una sola letra no es una forma de diccionario que valga la pena buscar (る, う…).
        // Sí vale sin raíz cuando la regla trae la palabra entera: 行って → 行く, 来て → 来る.
        if (nueva.length < 2) continue;
        const clave = `${nueva}\u0000${regla.sale ? regla.sale.join(',') : '*'}`;
        if (yaPasadas.has(clave)) continue;
        yaPasadas.add(clave);
        const cambios = [...actual.cambios, regla.nombre];
        siguiente.push({ palabra: nueva, tipos: regla.sale, cambios });
        const puedeSerDeDiccionario = !regla.sale || regla.sale.some(tipo => DE_DICCIONARIO.includes(tipo));
        if (puedeSerDeDiccionario && !vistas.has(nueva)) {
          vistas.add(nueva);
          salida.push({ palabra: nueva, cambios });
        }
      }
    }
    nivel = siguiente;
  }
  return salida.slice(0, max);
}

const CAMBIOS_EN: Record<string, string> = {
  'forma -te': 'te-form', pasado: 'past', negativo: 'negative', cortés: 'polite', volitivo: 'volitional',
  progresivo: 'progressive', completivo: 'completive', preparativo: 'preparatory', 'pasiva/potencial': 'passive/potential',
  pasiva: 'passive', causativa: 'causative', potencial: 'potential', deseo: 'desire', condicional: 'conditional',
  alternativo: '-tari', 'partícula final': 'sentence-final particle', 'negativo coloquial': 'colloquial negative', coloquial: 'colloquial', imperativo: 'imperative', adverbio: 'adverb', sustantivo: 'noun', apariencia: 'appearance',
};

/** El nombre de un cambio, para la app en inglés. */
export function nombreCambioEn(nombre: string): string {
  return CAMBIOS_EN[nombre] || nombre;
}
