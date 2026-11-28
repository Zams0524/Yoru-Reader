// Una palabra conjugada da su forma de diccionario, para poder buscarla.
// Ejecutar: node tests/run-desconjugar-test.mjs
import { formasBase } from '../frontend/utils/desconjugar';

let failures = 0;
function check(condicion: boolean, nombre: string) {
  if (condicion) console.log(`  ok  ${nombre}`);
  else { failures += 1; console.error(`FALLA  ${nombre}`); }
}

/** La forma esperada sale entre las candidatas que `lookupWord` prueba, y en qué puesto. */
function sale(conjugada: string, base: string, puestoMax = 10) {
  const candidatas = formasBase(conjugada, 10).map(f => f.palabra);
  const puesto = candidatas.indexOf(base);
  check(puesto >= 0 && puesto < puestoMax, `${conjugada} → ${base} (puesto ${puesto + 1}: ${candidatas.join(' ')})`);
}

sale('上がって', '上がる', 1); // el caso de zams
sale('上がった', '上がる', 1);
sale('食べて', '食べる');
sale('食べなかった', '食べる');
sale('食べています', '食べる');
sale('食べていた', '食べる');
sale('食べられる', '食べる');
sale('書いて', '書く', 1);
sale('泳いで', '泳ぐ', 1);
sale('話して', '話す', 1);
sale('読んで', '読む', 1);
sale('行って', '行く');
sale('買わない', '買う', 1);
sale('勉強して', '勉強する');
sale('来なかった', '来る');
sale('高かった', '高い', 1);
sale('高くない', '高い');
sale('高くて', '高い', 1);
sale('食べたい', '食べる', 1);
sale('書きました', '書く');
sale('書かれた', '書く');
sale('読めば', '読む', 1);
sale('しまった', 'しまう');
sale('見ちゃった', '見る');
// Habla coloquial de los diálogos.
sale('わかんねぇな', 'わかる'); // el caso de zams
sale('分かんねぇな', '分かる');
sale('わかんねぇ', 'わかる');
sale('わかんない', 'わかる');
sale('わからん', 'わかる');
sale('知らねぇよ', '知る');
sale('行くな', '行く');
sale('食べるよ', '食べる', 3);
sale('すげぇ', 'すごい');
sale('やっちまった', 'やる');

const cambios = formasBase('食べなかった').find(f => f.palabra === '食べる')?.cambios;
check(JSON.stringify(cambios) === JSON.stringify(['pasado', 'negativo']), `cambios de 食べなかった: ${JSON.stringify(cambios)}`);
check(formasBase('').length === 0, 'vacío: nada');
check(!formasBase('上がって').some(f => f.palabra === '上がって'), 'no devuelve la propia palabra');
check(!formasBase('る').some(f => !f.palabra), 'no devuelve palabras vacías');

if (failures > 0) {
  console.error(`\n${failures} fallos`);
  process.exit(1);
}
console.log('\ntodo bien');
