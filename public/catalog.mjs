export const categories = {
  xis: 'Xis', burgers: 'Hambúrgueres', donuts: 'Donuts', fries: 'Batatas',
  drinks: 'Bebidas', test: 'Teste'
};

const donut = (id, name, topping, filling) =>
  [id, name, 1699, 'donuts', `Cobertura: ${topping}. Recheio: ${filling}.`];

export const products = [
  ['x-salada', 'X-Salada', 2499, 'xis', 'Pão prensado, hambúrguer, queijo, presunto, alface, tomate e maionese.'],
  ['x-da-casa', 'X-da Casa', 2899, 'xis', 'Pão prensado, hambúrguer, queijo, ovo, presunto, alface, tomate e maionese.'],
  ['x-frango', 'X-Frango', 2699, 'xis', 'Pão prensado, peito de frango, queijo, presunto, ovo, alface, tomate e maionese.'],
  ['x-bacon', 'X-Bacon', 2999, 'xis', 'Pão prensado, hambúrguer, bacon, presunto, queijo, alface, tomate e maionese.'],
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
  ['nutella', 'Adicional de Nutella', 400, 'donuts', 'Adicione até uma porção por donut.', 'spread'],
  ['fritas-adicional', 'Fritas adicionais', 599, 'fries', 'Adicional ao xis ou hambúrguer.', 'fries'],
  ['fritas-300g', 'Batatas fritas 300 g', 1999, 'fries', 'Porção de 300 g.', 'fries'],
  ['refri-lata', 'Refrigerante lata', 600, 'drinks', '', 'cola-can'],
  ['refri-600', 'Refrigerante 600 ml', 800, 'drinks', '', 'cola-bottle'],
  ['refri-2l', 'Refrigerante 2 litros', 1500, 'drinks', '', 'cola-bottle'],
  ['agua-sem-gas', 'Água sem gás', 400, 'drinks', '', 'water'],
  ['agua-com-gas', 'Água com gás', 400, 'drinks', '', 'water'],
  ['suco-300', 'Suco natural 300 ml', 800, 'drinks', '', 'juice'],
  ['suco-500', 'Suco natural 500 ml', 1000, 'drinks', '', 'juice'],
  ['teste', 'Donut de teste', 100, 'test', 'Item fictício para testar o pagamento.', 'rosa']
].map(([id, name, cents, category, description, image = id]) => ({ id, name, cents, category, description, image }));

export const donutPrices = [0, 1699, 2999, 4499, 5999];
export const softDrinks = { coca: 'Coca-Cola', guarana: 'Guaraná' };
export const isDonut = product => product.category === 'donuts' && product.id !== 'nutella';
export const isSoftDrink = product => product.id.startsWith('refri-');
export const ingredients = product => ['xis', 'burgers'].includes(product.category)
  ? product.removableIngredients ?? product.description.replace(/\.$/, '').split(/, | e (?=[^,]+$)/).slice(1) : [];
export const abbreviations = {
  'hambúrguer': 'hamb', queijo: 'quei', presunto: 'pres', alface: 'alf', tomate: 'tom',
  maionese: 'maio', ovo: 'ovo', 'peito de frango': 'frg', bacon: 'bac',
  'molho especial': 'mol', 'cebola caramelizada': 'ceb'
};
export function customizationLabel(line) {
  return [softDrinks[line.drink], line.nutella && '+ Nutella',
    ...(line.without ?? []).map(ingredient => 'Sem ' + ingredient)].filter(Boolean).join(' · ');
}

export function priceCart(lines) {
  const count = predicate => lines.reduce((sum, line) => sum + (predicate(line) ? line.quantity : 0), 0);
  const donuts = count(isDonut);
  const sandwiches = count(line => ['xis', 'burgers'].includes(line.category));
  const subtotal = lines.reduce((sum, line) => sum + (line.cents + (line.nutella ? 400 : 0)) * line.quantity, 0);
  const comboDonuts = count(line => isDonut(line) && line.cents === donutPrices[1]);
  const donutTotal = Math.floor(comboDonuts / 4) * donutPrices[4] + donutPrices[comboDonuts % 4];
  const discount = comboDonuts * donutPrices[1] - donutTotal;
  return {
    total: subtotal - discount, discount,
    issue: count(line => line.id === 'nutella' || line.nutella) > donuts ? 'Escolha um donut para cada adicional de Nutella.'
      : count(line => line.id === 'fritas-adicional') > sandwiches ? 'Escolha um lanche para cada adicional de fritas.' : ''
  };
}
