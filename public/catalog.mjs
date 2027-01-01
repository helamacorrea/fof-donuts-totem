export const categories = {
  xis: 'Xis', burgers: 'Hambúrgueres', donuts: 'Donuts', fries: 'Batatas',
  drinks: 'Bebidas', hotdogs: 'Cachorros-quentes', pizza: 'Pizzas', acai: 'Açaí',
  brownies: 'Brownies', icecream: 'Sorvetes'
};

const donut = (id, name, topping, filling) =>
  [id, name, 1699, 'donuts', `Cobertura: ${topping}. Recheio: ${filling}.`];
const pizzaFlavors = [
  ['calabresa', 'Calabresa', 'Molho de tomate, mussarela, calabresa e orégano.'],
  ['mussarela', 'Mussarela', 'Molho de tomate, mussarela e orégano.'],
  ['file', 'Filé com Palha', 'Molho de tomate, mussarela, carne bovina, batata palha e orégano.'],
  ['frango', 'Frango com Catupiry', 'Molho de tomate, peito de frango, catupiry e orégano.'],
  ['vegetariana', 'Vegetariana', 'Molho de tomate, mussarela, milho, azeitona e orégano.'],
  ['milho', 'Milho', 'Molho de tomate, mussarela, milho e orégano.']
];
const hotdogToppings = ['maionese caseira', 'catchup', 'molho vermelho', 'milho', 'ervilha', 'batata palha'];

export const products = [
  ['x-salada', 'X-Salada', 2499, 'xis', 'Pão prensado, hambúrguer, queijo, presunto, alface, tomate e maionese.'],
  ['x-da-casa', 'X-da Casa', 2899, 'xis', 'Pão prensado, hambúrguer, queijo, ovo, presunto, alface, tomate e maionese.'],
  ['x-frango', 'X-Frango', 2699, 'xis', 'Pão prensado, peito de frango, queijo, presunto, ovo, alface, tomate e maionese.'],
  ['x-bacon', 'X-Bacon', 2999, 'xis', 'Pão prensado, hambúrguer, bacon, presunto, queijo, alface, tomate e maionese.'],
  ['xis-tudo', 'Xis-Tudo', 3499, 'xis', 'Pão prensado, hambúrguer, queijo, presunto, ovo, bacon, calabresa, batata palha, alface, tomate e maionese.'],
  ['burger', 'Burger', 1999, 'burgers', 'Pão com gergelim, hambúrguer, queijo, alface, tomate e molho especial.'],
  ['chicken-burger', 'Chicken Burger', 2499, 'burgers', 'Pão com gergelim, peito de frango, queijo, alface, tomate e molho especial.'],
  ['fof-burger', 'Fof Burger', 2799, 'burgers', 'Pão brioche, hambúrguer, queijo, alface, tomate, cebola caramelizada e molho especial.'],
  ['bacon-burger', 'Bacon Burger', 2999, 'burgers', 'Pão brioche, hambúrguer, bacon, queijo, alface, tomate, cebola caramelizada e molho especial.'],
  donut('chocolate', 'Chocolate', 'chocolate cremoso', 'chocolate preto'),
  donut('rosa', 'Rosa', 'chocolate branco', 'leite condensado'),
  donut('ouro-branco', 'Ouro Branco', 'chocolate preto e Ouro Branco', 'chocolate preto'),
  donut('oreo', 'Oreo', 'chocolate branco e Oreo', 'chocolate branco com cookies'),
  donut('charge', 'Charge', 'chocolate e amendoim', 'Mu-mu'),
  donut('fini', 'Fini', 'chocolate branco e Fini', 'leite condensado'),
  donut('pacoca', 'Paçoca', 'chocolate preto e paçoca', 'Mu-mu'),
  donut('mms', 'M&Ms', 'chocolate e M&Ms', 'chocolate preto'),
  donut('ovomaltine', 'Ovomaltine', 'chocolate e Ovomaltine', 'chocolate preto'),
  donut('kiwi', 'Kiwi', 'chocolate e kiwi', 'leite condensado'),
  donut('morango-moreno', 'Morango Moreno', 'chocolate e morango', 'morango'),
  donut('blend', 'Blend', 'chocolate preto e branco', 'morango'),
  donut('donut-do-amor', 'Donut do Amor', 'casquinha crocante', 'morango e leite condensado'),
  donut('banoffe', 'Banoffe', 'chocolate branco e suspiro', 'caramelo e banana'),
  donut('maracuja', 'Maracujá', 'chocolate branco e maracujá', 'maracujá'),
  ['nutella', 'Adicional de Nutella', 400, 'donuts', 'Troque o recheio original do donut por recheio de Nutella.', 'spread'],
  ['fritas-adicional', 'Fritas adicionais', 599, 'fries', 'Adicional ao xis ou hambúrguer.', 'fries'],
  ['fritas-300g', 'Batatas fritas 300 g', 1999, 'fries', 'Porção de 300 g.', 'fries'],
  ['refri-lata', 'Refrigerante lata', 600, 'drinks', '', 'cola-can'],
  ['refri-600', 'Refrigerante 600 ml', 800, 'drinks', '', 'cola-bottle'],
  ['refri-2l', 'Refrigerante 2 litros', 1500, 'drinks', '', 'cola-bottle'],
  ['agua-sem-gas', 'Água sem gás', 400, 'drinks', '', 'water'],
  ['agua-com-gas', 'Água com gás', 400, 'drinks', '', 'water'],
  ['suco-300', 'Suco natural 300 ml', 800, 'drinks', '', 'juice'],
  ['suco-500', 'Suco natural 500 ml', 1000, 'drinks', '', 'juice'],
  ...[['simples', 'Simples', 1599], ['duplo', 'Duplo', 1899], ['triplo', 'Triplo', 1999]].map(([id, name, cents], i) =>
    ['hotdog-' + id, 'Cachorro Quente ' + name, cents, 'hotdogs',
      `${i + 1} ${i ? 'salsichas' : 'salsicha'}, ${hotdogToppings.join(', ')}.`]),
  ...pizzaFlavors.flatMap(([id, name, description]) => [
    ['pizza-' + id + '-meia', name + ' · Meia', 3000, 'pizza', 'Meia porção da pizza de 30 cm. ' + description, 'pizza-' + id],
    ['pizza-' + id + '-inteira', name + ' · Inteira', 5000, 'pizza', 'Pizza de 30 cm. ' + description, 'pizza-' + id]
  ]),
  ['acai-400', 'Açaí no copo 400 ml', 1499, 'acai', 'Monte seu açaí com os adicionais que preferir.', 'acai'],
  ['brownie-preto', 'Brownie Chocolate Preto', 1000, 'brownies', 'Recheio cremoso de chocolate preto.', 'brownie'],
  ['brownie-branco', 'Brownie Chocolate Branco', 1000, 'brownies', 'Recheio cremoso de chocolate branco.', 'brownie'],
  ['brownie-doce-de-leite', 'Brownie Doce de Leite Mu-mu', 1000, 'brownies', 'Recheado com doce de leite Mu-mu.', 'brownie'],
  ['brownie-morango', 'Brownie Morango e Leite Condensado', 1000, 'brownies', 'Recheado com morango e leite condensado.', 'brownie'],
  ['brownie-nutella', 'Brownie Nutella Original', 1200, 'brownies', 'Recheado com Nutella Original.', 'brownie'],
  ['brownie-tradicional', 'Brownie Tradicional', 800, 'brownies', 'Sem recheio.', 'brownie'],
  ['cascao-sorvete', 'Cascão recheado com 2 bolas', 1000, 'icecream', 'Escolha o sabor de cada bola de sorvete.', 'sorvete'],
].map(([id, name, cents, category, description, image = id]) => ({ id, name, cents, category, description, image }));

export const donutPrices = [0, 1699, 2999, 4499, 5999];
export const softDrinks = { coca: 'Coca-Cola', guarana: 'Guaraná' };
export const isDonut = product => product.category === 'donuts' && product.id !== 'nutella';
export const isSoftDrink = product => product.id.startsWith('refri-');
export const ingredients = product => product.removableIngredients ?? (['xis', 'burgers', 'hotdogs'].includes(product.category)
  ? (product.id.startsWith('hotdog-') ? hotdogToppings :
    product.description.replace(/\.$/, '').split(/, | e (?=[^,]+$)/).slice(1)) : []);
export const scoopFlavors = ['Chocolate', 'Creme'];
export const scoopCount = product => product.id === 'cascao-sorvete' ? 2 : 0;
const acaiExtras = ['Leite condensado', 'Leite em pó', 'Banana', 'Morango', 'Amendoim', 'Granola',
  'Ovomaltine', 'Kiwi', 'M&Ms', 'Paçoca', 'Ganache de chocolate ao leite', 'Ganache de chocolate branco', 'Nutella']
  .map(name => ({ name, cents: name === 'Nutella' ? 400 : 300 }));
const brownieExtras = [{ name: 'Bola de sorvete', cents: 500 }];
export const productAdditions = product => product.id === 'acai-400' ? acaiExtras
  : product.id.startsWith('brownie-') ? brownieExtras : [];
export function productChoiceGroups(product) {
  if (product.choiceGroups) return product.choiceGroups;
  const option = name => ({ name, cents: 0 });
  if (isSoftDrink(product)) return [{ name: 'Escolha o refrigerante', multiple: false, options: Object.values(softDrinks).map(option) }];
  if (scoopCount(product)) return [1, 2].map(number => ({
    name: `Sabor da ${number}ª bola`, multiple: false, options: scoopFlavors.map(option)
  }));
  const additions = productAdditions(product);
  return additions.length ? [{ name: 'Adicionais', multiple: true, options: additions }] : [];
}

export function resolveChoices(product, selections) {
  const groups = productChoiceGroups(product);
  if (!Array.isArray(selections) || selections.length !== groups.length) return null;
  const choices = [];
  for (const [index, group] of groups.entries()) {
    const values = selections[index];
    if (!Array.isArray(values) || (!group.multiple && values.length !== 1) ||
        new Set(values).size !== values.length || values.some(value => !group.options.some(option => option.name === value))) return null;
    for (const option of group.options) {
      if (values.includes(option.name)) choices.push({ group: group.name, ...option });
    }
  }
  return choices;
}

export function legacySelections(product, line) {
  if (isSoftDrink(product)) return [[softDrinks[line.drink]]];
  if (scoopCount(product)) return Array.isArray(line.scoops) ? line.scoops.map(flavor => [flavor]) : null;
  if (productAdditions(product).length) return [line.additions ?? []];
  return [];
}

export function lineUnitCents(line) {
  return line.cents + (line.nutella ? 400 : 0) + [...(line.additions ?? []), ...(line.choices ?? [])].reduce((sum, option) => sum + option.cents, 0);
}
export const abbreviations = {
  'hambúrguer': 'hamb', queijo: 'quei', presunto: 'pres', alface: 'alf', tomate: 'tom',
  maionese: 'maio', ovo: 'ovo', 'peito de frango': 'frg', bacon: 'bac',
  'molho especial': 'mol', 'cebola caramelizada': 'ceb'
};
export function customizationLabel(line) {
  return [softDrinks[line.drink], line.nutella && '+ Nutella',
    ...(line.additions ?? []).map(option => '+ ' + option.name), ...(line.scoops ?? []),
    ...(line.choices ?? []).map(option => option.group + ': ' + option.name),
    ...(line.without ?? []).map(ingredient => 'Sem ' + ingredient)].filter(Boolean).join(' · ');
}

export function priceCart(lines) {
  const count = predicate => lines.reduce((sum, line) => sum + (predicate(line) ? line.quantity : 0), 0);
  const donuts = count(isDonut);
  const sandwiches = count(line => ['xis', 'burgers'].includes(line.category));
  const grossLineCents = lines.map(line => lineUnitCents(line) * line.quantity);
  const subtotal = grossLineCents.reduce((sum, cents) => sum + cents, 0);
  const isComboDonut = line => isDonut(line) && line.cents === donutPrices[1];
  const comboDonuts = count(isComboDonut);
  const donutTotal = Math.floor(comboDonuts / 4) * donutPrices[4] + donutPrices[comboDonuts % 4];
  const discount = comboDonuts * donutPrices[1] - donutTotal;
  let allocatedUnits = 0;
  let allocatedDiscount = 0;
  const lineSubtotals = lines.map((line, index) => {
    if (!discount || !isComboDonut(line)) return grossLineCents[index];
    allocatedUnits += line.quantity;
    const cumulativeDiscount = Math.floor(discount * allocatedUnits / comboDonuts);
    const lineDiscount = cumulativeDiscount - allocatedDiscount;
    allocatedDiscount = cumulativeDiscount;
    return grossLineCents[index] - lineDiscount;
  });
  return {
    total: subtotal - discount, discount, lineSubtotals,
    issue: count(line => line.id === 'nutella' || line.nutella) > donuts ? 'Escolha um donut para cada adicional de Nutella.'
      : count(line => line.id === 'fritas-adicional') > sandwiches ? 'Escolha um lanche para cada adicional de fritas.' : ''
  };
}
