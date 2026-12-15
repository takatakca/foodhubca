// Spanish counterparts of the public brand descriptions and cuisine labels in data/public/directory-seed.json.
// Keys are directory IDs: merchants may independently change their ordering-page slug or menu.
const bothKitchens = 'en nuestras cocinas de Notre-Dame-de-Grâce (NDG) y Saint-Léonard, en Montreal';

export const storefrontBrandCopyEs: Record<string, { description: string; cuisine: string[] } | undefined> = {
  'ppp-pizzeria': {
    cuisine: ['Pizza', 'Pollo asado', 'Poutine'],
    description: 'Pollo, pizza y poutine de nuestra cocina de Notre-Dame-de-Grâce (NDG), para recoger o a domicilio.',
  },
  ooeuf: {
    cuisine: ['Comida rápida', 'Hamburguesas', 'Hot dogs', 'Poutine'],
    description: `OOEUF es el local de comida rápida del barrio. Preparamos hamburguesas, hot dogs estilo Michigan, poutines y aros de cebolla ${bothKitchens}.`,
  },
  'dejeuner-montreal': {
    cuisine: ['Comida rápida', 'Combos', 'Poutine'],
    description: `Déjeuner Montréal sirve combos de hamburguesas con o sin queso, hot dogs al vapor o estilo Michigan, papas fritas y poutines con ingredientes extra. Los preparamos ${bothKitchens}.`,
  },
  'pi-pita': {
    cuisine: ['Cocina libanesa', 'Shawarma', 'Shish taouk'],
    description: `Pi Pita prepara comida callejera libanesa ${bothKitchens}. Ofrecemos pitas y wraps de shawarma, de shish taouk o mixtos, platos libaneses con ensalada a elegir, ensaladas de shish taouk o de shawarma y opciones vegetarianas.`,
  },
  'pita-libanais': {
    cuisine: ['Cocina libanesa', 'Comidas familiares', 'Shish taouk'],
    description: `Pita Libanais prepara comida libanesa para compartir ${bothKitchens}. Hay cuatro platos o cuatro pitas para la familia, combos para dos y shish taouk o shawarma en bocadillo, en poutine o en pizza.`,
  },
  'mythos-and-go': {
    cuisine: ['Cocina griega', 'Gyros', 'Souvlaki'],
    description: `Mythos & Go prepara comida callejera griega ${bothKitchens}. Servimos pitas y platos de gyros o de souvlaki, brochetas, ensalada griega y poutine, bocadillo o pizza con gyros.`,
  },
  'nutrition-shake': {
    cuisine: ['Comida saludable', 'Ensaladas proteicas', 'Comida vegetariana'],
    description: `Nutrition Shake prepara comidas ligeras y ricas en proteínas ${bothKitchens}. Hay ensaladas de pollo, de bistec, de gyros, César y de la casa, un combo de dos ensaladas proteicas, un bocadillo vegetariano, tacos de frijoles negros, agua y bebidas frías.`,
  },
  'bin-molle-bin-dure': {
    cuisine: ['Heladería', 'Postres'],
    description: `Bin Molle & Bin Dure es el local de postres helados del barrio. Preparamos granizados, gofres, crepas y tartas de queso con Oreo o chispas de chocolate ${bothKitchens}. También hay refrescos bien fríos.`,
  },
  ocrepe: {
    cuisine: ['Crepas', 'Gofres', 'Postres'],
    description: `OCRÊPE prepara crepas y gofres con la salsa que elijas, además de pasteles de Nutella, Ferrero Rocher y Oreo, ${bothKitchens}.`,
  },
  'gateaux-montreal': {
    cuisine: ['Pastelería', 'Pasteles', 'Tartas de queso'],
    description: `Gâteau Montréal (La Viennoise) es la pastelería del barrio. Preparamos pasteles de Ferrero Rocher, red velvet, zanahoria, limón y Skor, además de tartas de queso, ${bothKitchens}. Se venden enteros o por porción.`,
  },
  'taco-mexican': {
    cuisine: ['Cocina mexicana', 'Tacos', 'Burritos', 'Nachos'],
    description: `Taco Mexican prepara tacos, burritos, quesadillas y nachos con pollo, bistec, carne de res o frijoles negros ${bothKitchens}.`,
  },
  'pizza-inntime': {
    cuisine: ['Pizzería', 'Pizza'],
    description: `Pizza Inntime hornea pizzas con todo, pepperonata, napolitanas, vegetarianas, de pollo o de tocino ${bothKitchens}. También ofrece combos de pizza y poutine.`,
  },
  'pizza-algerie': {
    cuisine: ['Pizza', 'Combos de pizza'],
    description: 'Pizza Algérie prepara combos de pizza con muslos de pollo fritos, alitas o un bocadillo, además de pizza de bistec estilo Filadelfia y pan mágico, en nuestra cocina de Notre-Dame-de-Grâce (NDG), en el 6280 de la avenida Somerled, en Montreal.',
  },
  'po-poulet': {
    cuisine: ['Pollo frito', 'Alitas', 'Hamburguesas de pollo'],
    description: 'Po Poulet sirve pollo frito crujiente en Saint-Léonard. Hay porciones de 3, 4, 9 o 15 piezas con papas fritas, ensalada de col y salsa, además de alitas, nuggets y hamburguesas de pollo. Estamos en el 5839 de la rue Jean-Talon Est, en Montreal.',
  },
  'poulet-poulet': {
    cuisine: ['Alitas de pollo', 'Nuggets'],
    description: `Poulet Poulet prepara alitas y nuggets de pollo ${bothKitchens}. Se sirven en porciones de 6 a 25 piezas con papas fritas, salsa y Pepsi. También hay combos de hamburguesa con o sin queso y alitas.`,
  },
  'cafe-bolon': {
    cuisine: ['Cocina latinoamericana', 'Empanadas', 'Nachos'],
    description: `Café Bolon prepara bocados de inspiración latinoamericana ${bothKitchens}. Ofrece empanadas, quesadillas, nachos, burritos y tacos de carne de res, bistec o frijoles negros, además de pita y poutine estilo taco.`,
  },
  'place-afrique': {
    cuisine: ['Parrilla', 'Aperitivos'],
    description: `Place Afrique prepara samosas, empanadas jamaicanas, empanadas y platos de brochetas y souvlaki a la parrilla ${bothKitchens}.`,
  },
};
