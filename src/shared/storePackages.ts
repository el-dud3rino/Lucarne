import { classifyGroceryItem } from './groceryClassifier.js';
import { aggregateIngredients, formatQuantityNumber, normalizeIngredientName, normalizeUnit, parseFractionNumber } from './ingredientAggregator.js';
import type { GroceryCategory, RecipeIngredient } from './types.js';

/**
 * What stores actually sell, so a meal plan can be judged by what's left over: a recipe needs
 * 2 eggs, but you buy 12. Sizes are typical US supermarket packages; conversions are approximate.
 */

/**
 * fresh   = spoils within a week or two, so leftovers are real waste
 * freezes = the rest can go in the freezer
 * keeps   = lasts for weeks in the cupboard or fridge
 * staple  = most kitchens already have it; never counts as waste
 */
export type Shelf = 'fresh' | 'freezes' | 'keeps' | 'staple';

interface Pack {
  size: number;
  /** Quantity unit on the grocery list ("dozen" -> "1 dozen"); empty for plain counts */
  one: string;
  many: string;
  /** Package size shown after it, e.g. "16 oz" */
  detail?: string;
}

export interface PackageRule {
  key: string;
  label: string;
  match: RegExp;
  shelf: Shelf;
  /** Unit amounts are counted in, for display ("egg", "eggs") */
  unit: [string, string];
  /** How much one of each measure is, in that unit. '' = a plain count ("2 onions"). */
  per: { '': number; oz?: number; cup?: number; [unit: string]: number | undefined };
  /** Package sizes on the shelf. Omitted = sold by weight, so you buy what you need. */
  packs?: Pack[];
  /** Main protein, used to vary the week */
  protein?: string;
  /** Words to search recipes with when some is left over (defaults to the label) */
  search?: string;
}

const pack = (size: number, one: string, many: string, detail?: string): Pack => ({ size, one, many, detail });
const each: Pack[] = [pack(1, '', '')];
const cans = (oz: number): Pack[] => [pack(1, 'can', 'cans', `${oz} oz`)];
const produce = (key: string, label: string, match: RegExp, cupsEach: number, ozEach: number, shelf: Shelf = 'fresh'): PackageRule => ({
  key, label, match, shelf, unit: [label.toLowerCase().replace(/oes$/, 'o').replace(/s$/, ''), label.toLowerCase()],
  per: { '': 1, cup: 1 / cupsEach, oz: 1 / ozEach }, packs: each,
});
const meat = (key: string, label: string, match: RegExp, protein: string, ozEach: number): PackageRule => ({
  key, label, match, shelf: 'freezes', unit: ['oz', 'oz'], per: { '': ozEach, oz: 1, cup: 5 }, protein,
});
const herb = (key: string, label: string, match: RegExp): PackageRule => ({
  key, label, match, shelf: 'fresh', unit: ['cup', 'cups'],
  per: { '': 0.05, cup: 1, oz: 1, bunch: 1.5, sprig: 0.05, handful: 0.4 },
  packs: [pack(1.5, 'bunch', 'bunches')], search: label.replace(/^Fresh /, '').toLowerCase(),
});

/** First match wins, so specific names come before the words they contain ("chicken broth" before "chicken"). */
export const PACKAGE_RULES: PackageRule[] = [
  // --- Cupboard staples ---
  { key: 'staple', label: 'Staple', shelf: 'staple', unit: ['', ''], per: { '': 1 },
    match: /\b((?<!no )salt(?![- ](?:free|added))|black pepper|white pepper|chil[il]i? flakes|cardamom|whole cloves|ground pepper|pepper flakes|peppercorns?|cayenne|paprika|cumin|oregano|cinnamon|nutmeg|turmeric|coriander powder|ground coriander|chil[il]i? powder|curry powder|garlic powder|onion powder|ground ginger|garam masala|italian seasoning|seasonings?|dried (?:basil|thyme|rosemary|parsley|dill|sage|marjoram|herbs?)|(?:thyme|sage|bay) leaves|bay leaf|allspice|cloves? ground|olive oil|vegetable oil|canola oil|avocado oil|sesame oil|coconut oil|peanut oil|cooking spray|oil|vinegar|sugar(?! snap)|flour(?! tortilla)|corn ?starch|baking (?:powder|soda)|vanilla|honey|maple syrup|soy sauce|worcestershire|fish sauce|hot sauce|sriracha|ketchup|mustard|dijon|mayo|mayonnaise)\b|^(?:freshly )?(?:ground |cracked )?pepper$/ },
  // --- Cans, cartons, jars ---
  { key: 'broth', label: 'Broth', match: /\b(broth|stock)\b/, shelf: 'fresh', unit: ['cup', 'cups'], per: { '': 4, cup: 1, oz: 1 / 8, can: 1.8 }, packs: [pack(4, 'carton', 'cartons', '32 oz')], search: 'soup' },
  { key: 'coconut-milk', label: 'Coconut milk', match: /\bcoconut (?:milk|cream)\b/, shelf: 'freezes', unit: ['can', 'cans'], per: { '': 1, can: 1, cup: 1 / 1.7, oz: 1 / 13.5 }, packs: cans(13.5) },
  { key: 'tomato-paste', label: 'Tomato paste', match: /\btomato paste\b/, shelf: 'freezes', unit: ['tbsp', 'tbsp'], per: { '': 10, can: 10, cup: 16, oz: 10 / 6 }, packs: [pack(10, 'can', 'cans', '6 oz')] },
  { key: 'tomato-sauce', label: 'Tomato sauce', match: /\b(tomato sauce|passata|tomato puree)\b/, shelf: 'fresh', unit: ['oz', 'oz'], per: { '': 15, can: 15, oz: 1, cup: 8 }, packs: [pack(8, 'can', 'cans', '8 oz'), pack(15, 'can', 'cans', '15 oz')] },
  { key: 'pasta-sauce', label: 'Pasta sauce', match: /\b(marinara|(?:pasta|spaghetti) sauce)\b/, shelf: 'fresh', unit: ['oz', 'oz'], per: { '': 24, jar: 24, oz: 1, cup: 8 }, packs: [pack(24, 'jar', 'jars', '24 oz')], search: 'marinara' },
  { key: 'canned-tomatoes', label: 'Canned tomatoes', match: /\b((?:canned|crushed|stewed|fire[- ]roasted|san marzano)[\w\s-]* tomatoes|diced tomatoes|whole peeled tomatoes|tomatoes with (?:green )?chil[ie]+s|cans? [\w\s-]*tomatoes|rotel)\b/, shelf: 'fresh', unit: ['oz', 'oz'], per: { '': 14.5, can: 14.5, oz: 1, cup: 8 }, packs: [pack(14.5, 'can', 'cans', '14.5 oz'), pack(28, 'can', 'cans', '28 oz')] },
  { key: 'enchilada-sauce', label: 'Enchilada sauce', match: /\benchilada sauce\b/, shelf: 'fresh', unit: ['cup', 'cups'], per: { '': 1.25, can: 1.25, cup: 1, oz: 1 / 8 }, packs: [pack(1.25, 'can', 'cans', '10 oz')] },
  { key: 'salsa', label: 'Salsa', match: /\bsalsa\b/, shelf: 'keeps', unit: ['cup', 'cups'], per: { '': 2, jar: 2, cup: 1, oz: 1 / 8 }, packs: [pack(2, 'jar', 'jars', '16 oz')] },
  ...(['black', 'kidney', 'pinto', 'cannellini', 'white', 'navy', 'great northern', 'refried'] as const).map((b): PackageRule => ({
    key: `beans-${b.replace(' ', '-')}`, label: `${b[0].toUpperCase()}${b.slice(1)} beans`, match: new RegExp(`\\b${b} beans?\\b`), shelf: 'fresh', unit: ['can', 'cans'],
    per: { '': 1, can: 1, cup: 1 / 1.5, oz: 1 / 15 }, packs: cans(15), protein: 'beans' })),
  { key: 'chickpeas', label: 'Chickpeas', match: /\b(chickpeas?|garbanzos?)\b/, shelf: 'fresh', unit: ['can', 'cans'], per: { '': 1, can: 1, cup: 1 / 1.5, oz: 1 / 15 }, packs: cans(15), protein: 'beans' },
  // --- Dry goods ---
  { key: 'breadcrumbs', label: 'Breadcrumbs', match: /\b(bread ?crumbs?|panko)\b/, shelf: 'keeps', unit: ['cup', 'cups'], per: { '': 1, cup: 1, oz: 0.5 }, packs: [pack(4, 'box', 'boxes', '8 oz')] },
  { key: 'egg-noodles', label: 'Egg noodles', match: /\begg noodles?\b/, shelf: 'keeps', unit: ['oz', 'oz'], per: { '': 12, oz: 1, cup: 2 }, packs: [pack(12, 'bag', 'bags', '12 oz')] },
  { key: 'pasta', label: 'Pasta', match: /\b(pasta|spaghetti|penne|macaroni|rigatoni|fettuccine|linguine|farfalle|fusilli|rotini|orzo|ziti|cavatappi|(?:elbow|bow ?tie|pasta) (?:noodles|shells)|lasagna (?:noodles|sheets))\b/, shelf: 'keeps', unit: ['oz', 'oz'], per: { '': 16, oz: 1, cup: 3.5 }, packs: [pack(16, 'box', 'boxes', '16 oz')] },
  { key: 'rice', label: 'Rice', match: /\brice\b(?! (?:noodles?|vinegar|wine|paper))/, shelf: 'keeps', unit: ['cup', 'cups'], per: { '': 1, cup: 1, oz: 1 / 7 }, packs: [pack(4.5, 'bag', 'bags', '2 lb')] },
  { key: 'quinoa', label: 'Quinoa', match: /\bquinoa\b/, shelf: 'keeps', unit: ['cup', 'cups'], per: { '': 1, cup: 1, oz: 1 / 6 }, packs: [pack(2, 'bag', 'bags', '12 oz')] },
  { key: 'tortillas-corn', label: 'Corn tortillas', match: /\bcorn tortillas?\b/, shelf: 'freezes', unit: ['tortilla', 'tortillas'], per: { '': 1, oz: 1 }, packs: [pack(30, 'pack', 'packs', '30 count')], search: 'corn tortilla' },
  { key: 'tortillas', label: 'Flour tortillas', match: /\btortillas?\b(?! chips?)/, shelf: 'freezes', unit: ['tortilla', 'tortillas'], per: { '': 1, oz: 0.6 }, packs: [pack(10, 'pack', 'packs', '10 count')], search: 'tortilla' },
  { key: 'buns', label: 'Buns', match: /\b(?:burger |hamburger |hot dog |brioche |slider )?(?:buns|rolls)\b/, shelf: 'freezes', unit: ['bun', 'buns'], per: { '': 1 }, packs: [pack(8, 'pack', 'packs', '8 count')] },
  // --- Dairy & eggs ---
  { key: 'eggs', label: 'Eggs', match: /\beggs?\b(?! rolls?| noodles?)/, shelf: 'fresh', unit: ['egg', 'eggs'], per: { '': 1, dozen: 12, cup: 5, oz: 0.5 }, packs: [pack(12, 'dozen', 'dozen')], search: 'egg' },
  { key: 'butter', label: 'Butter', match: /(?<!peanut |almond |apple |cookie )\bbutter\b(?! beans?| lettuce| chicken)/, shelf: 'keeps', unit: ['tbsp', 'tbsp'], per: { '': 1, stick: 8, cup: 16, oz: 2 }, packs: [pack(32, 'box', 'boxes', '4 sticks')] },
  { key: 'sour-cream', label: 'Sour cream', match: /\b(sour cream|cr[eè]me fra[iî]che)\b/, shelf: 'fresh', unit: ['cup', 'cups'], per: { '': 1, cup: 1, oz: 1 / 8 }, packs: [pack(1, 'container', 'containers', '8 oz'), pack(2, 'container', 'containers', '16 oz')] },
  { key: 'cream-cheese', label: 'Cream cheese', match: /\bcream cheese\b/, shelf: 'fresh', unit: ['oz', 'oz'], per: { '': 8, oz: 1, cup: 8 }, packs: [pack(8, 'pkg', 'pkgs', '8 oz')] },
  { key: 'heavy-cream', label: 'Heavy cream', match: /\b((?:heavy|whipping|double|thickened|heavy whipping) cream|half[- ]and[- ]half)\b/, shelf: 'fresh', unit: ['cup', 'cups'], per: { '': 1, cup: 1, oz: 1 / 8 }, packs: [pack(1, 'carton', 'cartons', '1/2 pint'), pack(2, 'carton', 'cartons', '1 pint')] },
  { key: 'buttermilk', label: 'Buttermilk', match: /\bbuttermilk\b/, shelf: 'fresh', unit: ['cup', 'cups'], per: { '': 1, cup: 1, oz: 1 / 8 }, packs: [pack(2, 'carton', 'cartons', '1 pint')] },
  { key: 'yogurt', label: 'Plain yogurt', match: /\byogh?urt\b/, shelf: 'fresh', unit: ['cup', 'cups'], per: { '': 1, cup: 1, oz: 1 / 8 }, packs: [pack(4, 'container', 'containers', '32 oz'), pack(0.66, 'cup', 'cups', '5.3 oz')], search: 'greek yogurt' },
  { key: 'ricotta', label: 'Ricotta', match: /\bricotta\b/, shelf: 'fresh', unit: ['cup', 'cups'], per: { '': 2, cup: 1, oz: 1 / 8 }, packs: [pack(2, 'container', 'containers', '15 oz')] },
  { key: 'parmesan', label: 'Parmesan', match: /\b(parmesan|parmigiano|pecorino|romano cheese)\b/, shelf: 'keeps', unit: ['oz', 'oz'], per: { '': 4, oz: 1, cup: 3.5 }, packs: [pack(8, 'container', 'containers', '8 oz')] },
  ...([['cheddar', 'Cheddar', /\bcheddar\b/], ['mozzarella', 'Mozzarella', /\bmozzarella\b/], ['monterey-jack', 'Monterey Jack', /\b(monterey|pepper) ?jack\b/], ['mexican-cheese', 'Mexican blend cheese', /\b(mexican|taco)[\w\s-]*cheese\b/]] as Array<[string, string, RegExp]>).map(([key, label, match]): PackageRule => ({
    key, label, match, shelf: 'freezes', unit: ['oz', 'oz'], per: { '': 8, oz: 1, cup: 4, slice: 0.75 }, packs: [pack(8, 'bag', 'bags', '8 oz')] })),
  { key: 'feta', label: 'Feta', match: /\bfeta\b/, shelf: 'fresh', unit: ['oz', 'oz'], per: { '': 6, oz: 1, cup: 5 }, packs: [pack(6, 'container', 'containers', '6 oz')] },
  { key: 'milk', label: 'Milk', match: /(?<!almond |oat |soy |condensed |evaporated )\bmilk\b/, shelf: 'fresh', unit: ['cup', 'cups'], per: { '': 1, cup: 1, oz: 1 / 8 }, packs: [pack(8, 'carton', 'cartons', '1/2 gallon')] },
  // --- Meat & fish: bought by weight ---
  meat('ground-beef', 'Ground beef', /\b(ground (?:beef|chuck)|(?:beef|hamburger) mince|minced beef|hamburger meat)\b/, 'beef', 16),
  meat('ground-turkey', 'Ground turkey', /\b(ground turkey|turkey mince)\b/, 'turkey', 16),
  meat('ground-chicken', 'Ground chicken', /\b(ground chicken|chicken mince)\b/, 'chicken', 16),
  meat('ground-pork', 'Ground pork', /\b(ground pork|pork mince)\b/, 'pork', 16),
  { key: 'rotisserie', label: 'Rotisserie chicken', match: /\b(rotisserie|(?:cooked|shredded|leftover)[\w\s,]*chicken)\b/, shelf: 'fresh', unit: ['cup', 'cups'], per: { '': 4, cup: 1, oz: 0.2 }, packs: [pack(4, '', '')], protein: 'chicken', search: 'shredded chicken' },
  meat('chicken-breast', 'Chicken breasts', /\bchicken (?:breasts?|tenders?|tenderloins?|cutlets?)\b/, 'chicken', 8),
  meat('chicken-thighs', 'Chicken thighs', /\bchicken thighs?\b/, 'chicken', 5),
  meat('chicken', 'Chicken', /\bchicken\b/, 'chicken', 8),
  { key: 'bacon', label: 'Bacon', match: /\b(bacon|pancetta)\b/, shelf: 'freezes', unit: ['slice', 'slices'], per: { '': 1, slice: 1, oz: 1, cup: 8 }, packs: [pack(14, 'pack', 'packs', '12 oz')], protein: 'pork' },
  { key: 'sausage', label: 'Sausage', match: /\b(sausages?|chorizo|andouille|kielbasa)\b/, shelf: 'freezes', unit: ['oz', 'oz'], per: { '': 3.2, oz: 1 }, packs: [pack(14, 'pack', 'packs', '14 oz'), pack(16, 'pack', 'packs', '16 oz')], protein: 'pork' },
  meat('beef', 'Beef', /\b(beef|steaks?|chuck roast|brisket|sirloin)\b/, 'beef', 8),
  meat('pork', 'Pork', /\b(pork|ham)\b/, 'pork', 8),
  meat('turkey', 'Turkey', /\bturkey\b/, 'turkey', 16),
  meat('shrimp', 'Shrimp', /\b(shrimp|prawns?)\b/, 'fish', 0.7),
  meat('fish', 'Fish fillets', /\b(salmon|cod|tilapia|halibut|mahi|trout|white fish|fish fillets?)\b/, 'fish', 6),
  { key: 'tofu', label: 'Tofu', match: /\btofu\b/, shelf: 'fresh', unit: ['oz', 'oz'], per: { '': 14, oz: 1, cup: 8 }, packs: [pack(14, 'pkg', 'pkgs', '14 oz')], protein: 'tofu' },
  // --- Fresh produce ---
  { key: 'garlic', label: 'Garlic', match: /\bgarlic\b/, shelf: 'keeps', unit: ['clove', 'cloves'], per: { '': 1, clove: 1, head: 10, tbsp: 3, tsp: 1, cup: 48 }, packs: [pack(10, 'head', 'heads')] },
  { key: 'ginger', label: 'Fresh ginger', match: /\bginger\b/, shelf: 'keeps', unit: ['tbsp', 'tbsp'], per: { '': 1, cup: 16, oz: 4 }, packs: [pack(6, '', '')] },
  herb('cilantro', 'Fresh cilantro', /\b(cilantro|coriander)\b/),
  herb('parsley', 'Fresh parsley', /\bparsley\b/),
  herb('basil', 'Fresh basil', /\bbasil\b/),
  herb('mint', 'Fresh mint', /\bmint\b/),
  herb('dill', 'Fresh dill', /\bdill\b(?! pickles?)/),
  herb('chives', 'Fresh chives', /\bchives?\b/),
  { key: 'green-onions', label: 'Green onions', match: /\b(green onions?|scallions?|spring onions?)\b/, shelf: 'fresh', unit: ['stalk', 'stalks'], per: { '': 1, stalk: 1, bunch: 7, cup: 8, oz: 2 }, packs: [pack(7, 'bunch', 'bunches')], search: 'green onion' },
  { key: 'lemons', label: 'Lemons', match: /\blemons?\b(?!grass| pepper)/, shelf: 'fresh', unit: ['lemon', 'lemons'], per: { '': 1, cup: 16 / 3, oz: 2 / 3 }, packs: each },
  { key: 'limes', label: 'Limes', match: /\blimes?\b/, shelf: 'fresh', unit: ['lime', 'limes'], per: { '': 1, cup: 8, oz: 1 }, packs: each },
  { key: 'celery', label: 'Celery', match: /\bcelery\b/, shelf: 'fresh', unit: ['stalk', 'stalks'], per: { '': 1, stalk: 1, cup: 2, bunch: 9, head: 9, oz: 0.6 }, packs: [pack(9, 'bunch', 'bunches')] },
  { key: 'carrots', label: 'Carrots', match: /^(?!.*cabbage).*\bcarrots?\b/, shelf: 'keeps', unit: ['carrot', 'carrots'], per: { '': 1, cup: 2, oz: 0.4 }, packs: [pack(6, 'bag', 'bags', '1 lb')] },
  { key: 'cabbage', label: 'Cabbage', match: /\b(cabbage|coleslaw mix)\b/, shelf: 'fresh', unit: ['cup', 'cups'], per: { '': 8, head: 8, cup: 1, oz: 0.3 }, packs: [pack(8, 'head', 'heads')] },
  { key: 'spinach', label: 'Baby spinach', match: /\bspinach\b/, shelf: 'fresh', unit: ['oz', 'oz'], per: { '': 5, oz: 1, cup: 1, handful: 1, bunch: 8, bag: 5 }, packs: [pack(5, 'bag', 'bags', '5 oz'), pack(10, 'bag', 'bags', '10 oz')], search: 'spinach' },
  { key: 'kale', label: 'Kale', match: /\bkale\b/, shelf: 'fresh', unit: ['cup', 'cups'], per: { '': 6, bunch: 6, cup: 1, oz: 0.6 }, packs: [pack(6, 'bunch', 'bunches')] },
  { key: 'lettuce', label: 'Romaine lettuce', match: /\b(lettuce|romaine)\b/, shelf: 'fresh', unit: ['cup', 'cups'], per: { '': 6, head: 6, cup: 1, oz: 0.5 }, packs: [pack(6, 'head', 'heads')], search: 'romaine' },
  { key: 'broccoli', label: 'Broccoli', match: /\bbroccoli\b/, shelf: 'fresh', unit: ['cup', 'cups'], per: { '': 4, head: 4, cup: 1, oz: 0.33 }, packs: [pack(4, 'head', 'heads')] },
  { key: 'cauliflower', label: 'Cauliflower', match: /\bcauliflower\b/, shelf: 'fresh', unit: ['cup', 'cups'], per: { '': 6, head: 6, cup: 1, oz: 0.25 }, packs: [pack(6, 'head', 'heads')] },
  { key: 'mushrooms', label: 'Mushrooms', match: /\bmushrooms?\b(?! soup)/, shelf: 'fresh', unit: ['oz', 'oz'], per: { '': 0.7, oz: 1, cup: 3 }, packs: [pack(8, 'pkg', 'pkgs', '8 oz')] },
  { key: 'cherry-tomatoes', label: 'Cherry tomatoes', match: /\b(cherry|grape)\b.*\btomatoes\b/, shelf: 'fresh', unit: ['cup', 'cups'], per: { '': 0.07, cup: 1, oz: 0.18 }, packs: [pack(2, 'pint', 'pints')] },
  { key: 'corn', label: 'Frozen corn', match: /\bcorn\b(?! (?:chips?|syrup|bread|flour|meal))/, shelf: 'keeps', unit: ['cup', 'cups'], per: { '': 0.75, can: 1.5, cup: 1, oz: 0.2 }, packs: [pack(2.5, 'bag', 'bags', '12 oz')] },
  { key: 'peas', label: 'Frozen peas', match: /(?<!snap |snow |split )\bpeas\b/, shelf: 'keeps', unit: ['cup', 'cups'], per: { '': 1, cup: 1, oz: 0.2 }, packs: [pack(2.5, 'bag', 'bags', '12 oz')] },
  produce('jalapenos', 'Jalapenos', /\bjalape[nñ]os?\b/, 0.25, 1),
  produce('bell-peppers', 'Bell peppers', /\b((?:bell|red|green|yellow|orange|sweet) (?:bell )?peppers?|capsicum)\b/, 1, 6),
  produce('red-onions', 'Red onions', /\bred onions?\b/, 1.25, 7, 'keeps'),
  produce('shallots', 'Shallots', /\bshallots?\b/, 0.33, 1.5, 'keeps'),
  produce('onions', 'Yellow onions', /\bonions?\b/, 1.25, 7, 'keeps'),
  produce('sweet-potatoes', 'Sweet potatoes', /\bsweet potato(?:es)?\b/, 1.5, 8, 'keeps'),
  { key: 'potatoes', label: 'Potatoes', match: /\bpotato(?:es)?\b(?! chips?| starch)/, shelf: 'keeps', unit: ['oz', 'oz'], per: { '': 7, oz: 1, cup: 5.5 } },
  produce('zucchini', 'Zucchini', /\b(zucchinis?|courgettes?)\b/, 1.5, 7),
  produce('cucumbers', 'Cucumbers', /\bcucumbers?\b/, 2, 10),
  produce('avocados', 'Avocados', /\bavocados?\b/, 1, 6),
  produce('squash', 'Butternut squash', /\bbutternut squash\b/, 4, 40, 'keeps'),
  produce('tomatoes', 'Tomatoes', /\btomato(?:es)?\b/, 1, 5),
  { key: 'green-beans', label: 'Green beans', match: /\bgreen beans?\b/, shelf: 'fresh', unit: ['oz', 'oz'], per: { '': 0.2, oz: 1, cup: 4 } },
  { key: 'asparagus', label: 'Asparagus', match: /\basparagus\b/, shelf: 'fresh', unit: ['oz', 'oz'], per: { '': 0.7, oz: 1, bunch: 16, cup: 5 }, packs: [pack(16, 'bunch', 'bunches')] },
];

const VULGAR = /[½⅓⅔¼¾⅛⅜⅝⅞]/g;
const NUM = String.raw`(?:\d+ \d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)`;
const WEIGHT = new RegExp(String.raw`(\d+(?:\.\d+)?)\s*-?\s*(ounces?|oz|pounds?|lbs?|grams?|g|kg|ml)\b`, 'g');
const CONTAINER = /\b(can|tin|jar|package|pkg|packet|pack|bag|box|carton|container|bottle|block|tub)s?\b/;
const SIZE_WORDS = /^(?:x|of|about|heaped|heaping|packed|scant|generous|extra|small|medium|large|big|jumbo|-?sized|whole)[\s-]+/;
const OZ: Record<string, number> = { oz: 1, lb: 16, g: 1 / 28.35, kg: 35.27 };
const CUPS: Record<string, number> = { cup: 1, tbsp: 1 / 16, tsp: 1 / 48, 'fl oz': 1 / 8, pint: 2, quart: 4, gallon: 16, ml: 1 / 240, L: 4.17 };

const unescapeText = (s: string) =>
  s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&\w+;/g, ' ');

/** The item itself, without "(or ...)" alternatives, prep notes or anything in brackets. */
export function primaryText(text: string): string {
  return unescapeText(text).toLowerCase().replace(/\([^)]*\)?/g, ' ').replace(/[()®™]/g, ' ').split(/ or | for |,|;/)[0].replace(/^[\s\-•*]+/, '').replace(/\s+/g, ' ').trim();
}

export function findRule(ing: Pick<RecipeIngredient, 'name' | 'notes'>): PackageRule | null {
  const find = (s: string) => (s ? PACKAGE_RULES.find((r) => r.match.test(s)) ?? null : null);
  // "boneless, skinless chicken thighs" is saved as name "boneless" + notes "skinless chicken thighs".
  return find(primaryText(ing.name)) ?? find(unescapeText(`${ing.name} ${ing.notes || ''}`).toLowerCase());
}

/** Amount and measure from a recipe line, including "1 (14 oz) can", "700g / 25oz", "6-8 small" and "zest of 1 lemon". */
export function parseAmount(ing: Pick<RecipeIngredient, 'name' | 'quantity' | 'unit'>): { amount: number; unit: string; packOz?: number } | null {
  let s = unescapeText(`${ing.quantity ?? ''} ${ing.unit || ''} ${ing.name}`)
    .toLowerCase()
    .replace(VULGAR, (v) => ` ${{ '½': '1/2', '⅓': '1/3', '⅔': '2/3', '¼': '1/4', '¾': '3/4', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8' }[v]} `)
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-•*]+/, '')
    .trim();
  const lead = s.match(new RegExp(`^(?:about |~)?(${NUM})(?:\\s*(?:-|to)\\s*(${NUM})(?!\\s*-?\\s*(?:ounces?|oz)\\b.*\\bcan))?\\s*`));
  if (!lead) {
    const inner = s.match(new RegExp(`\\b(?:of|from) (${NUM})\\b`)); // "zest of 1 lemon"
    const n = inner && parseFractionNumber(inner[1]);
    return n ? { amount: n, unit: '' } : null;
  }
  const amount = parseFractionNumber(lead[2] ?? lead[1]);
  if (!amount) return null;
  s = s.slice(lead[0].length);

  // "(14 oz) can", "14-ounce can", "can ... (15 ounces)": the weight is the size of one container.
  const container = s.match(CONTAINER);
  if (container && container.index! < 45) {
    const unit = container[1] === 'tin' ? 'can' : container[1];
    const direct = s.match(/^(ounces?|oz|pounds?|lbs?|grams?|g|cups?|tbsp|tablespoons?|tsp|teaspoons?)\b/);
    if (!direct) {
      const w = [...s.matchAll(WEIGHT)][0];
      const wu = w && normalizeUnit(w[2]);
      const packOz = w && wu ? (OZ[wu] ? Number(w[1]) * OZ[wu] : wu === 'ml' ? Number(w[1]) / 29.6 : undefined) : undefined;
      return { amount, unit, packOz };
    }
  }
  s = s.replace(/^\([^)]*\)\s*/, '');
  while (SIZE_WORDS.test(s)) s = s.replace(SIZE_WORDS, '');
  const word = s.match(/^(fl\.? ?oz|fluid ounces?|[a-z]+)\b/)?.[1] ?? '';
  const unit = /^handfuls?$/.test(word) ? 'handful' : normalizeUnit(word);
  return { amount, unit: unit ?? '' };
}

/** Converts a recipe amount into the rule's own unit; null when the measure doesn't fit ("2 pieces of milk"). */
export function toRuleAmount(rule: PackageRule, a: { amount: number; unit: string; packOz?: number }): number | null {
  if (a.packOz && rule.per.oz) return a.amount * a.packOz * rule.per.oz;
  const own = rule.per[a.unit];
  if (own !== undefined) return a.amount * own;
  if (OZ[a.unit] && rule.per.oz) return a.amount * OZ[a.unit] * rule.per.oz;
  if (CUPS[a.unit] && rule.per.cup) return a.amount * CUPS[a.unit] * rule.per.cup;
  const container = rule.packs?.find((p) => p.one === a.unit);
  if (container) return a.amount * container.size;
  return null;
}

/** What to buy to cover `need`: the packages that leave the least behind, then the fewest of them. */
export function choosePacks(packs: Pack[], need: number): { pack: Pack; count: number; total: number } {
  return packs
    .map((p) => {
      const count = Math.max(1, Math.ceil(need / p.size - 0.05)); // 4.1 cups from a 4-cup carton is fine
      return { pack: p, count, total: count * p.size };
    })
    .sort((a, b) => a.total - b.total || a.count - b.count)[0];
}

export type ReviewStatus =
  /** Used up (80% or more), or bought by weight */
  | 'complete'
  /** Fresh food would be left over */
  | 'leftover'
  /** Some left, but it keeps in the cupboard, fridge or freezer */
  | 'keeps'
  | 'staple'
  /** Package size or amount isn't known, so it can't be checked */
  | 'unknown';

export interface ReviewLine {
  key: string;
  label: string;
  status: ReviewStatus;
  /** Grocery-list quantity, e.g. "1 dozen" or "2 cans (15 oz)" */
  buy: string;
  /** e.g. "6 of 12 eggs"; empty when unknown */
  used: string;
  /** e.g. "6 eggs"; empty when nothing meaningful is left */
  left: string;
  /** Share of what you buy that goes unused, in packages (0.5 = half a package) */
  waste: number;
  category: GroceryCategory;
  recipes: string[];
  shelf: Shelf | null;
  search: string;
}

export interface PlanRecipe {
  title: string;
  servings: number | null;
  ingredients: RecipeIngredient[];
}

/** How many times to make a recipe for this many people, in half steps ("make 1.5x"). */
export function recipeScale(servings: number | null, people: number): number {
  if (!servings || servings < 1 || people < 1) return 1;
  return Math.min(3, Math.max(0.5, Math.ceil((people / servings) * 2 - 0.1) / 2));
}

interface Need {
  rule: PackageRule | null;
  key: string;
  label: string;
  /** null = the recipe doesn't say, or the measure doesn't convert */
  amount: number | null;
  ing: RecipeIngredient;
}

const needCache = new WeakMap<RecipeIngredient[], Need[]>();
function needsOf(recipe: PlanRecipe): Need[] {
  const cached = needCache.get(recipe.ingredients);
  if (cached) return cached;
  const needs: Need[] = [];
  for (const ing of recipe.ingredients) {
    const text = primaryText(ing.name);
    if (!text || /^optional\b/.test(text) || /^(?:(?:hot|cold|warm|boiling|ice) )?water\b/.test(text) || /\b(?:pasta|cooking) water\b/.test(text)) continue;
    const rule = findRule(ing);
    if (rule?.key === 'staple') {
      const name = (text.match(rule.match)?.[0] ?? text).trim();
      const label = name.charAt(0).toUpperCase() + name.slice(1);
      needs.push({ rule, key: `staple:${normalizeIngredientName(name)}`, label, amount: null, ing });
    } else if (rule) {
      const parsed = parseAmount(ing);
      let amount = parsed ? toRuleAmount(rule, parsed) : null;
      if (amount !== null && rule.key === 'rice' && /\bcooked\b/.test(text)) amount /= 3; // bought dry
      needs.push({ rule, key: rule.key, label: rule.label, amount, ing });
    } else {
      const name = text.replace(new RegExp(`^${NUM}\\s*`), '').trim() || text;
      needs.push({ rule: null, key: `other:${normalizeIngredientName(name)}`, label: name.charAt(0).toUpperCase() + name.slice(1), amount: null, ing });
    }
  }
  needCache.set(recipe.ingredients, needs);
  return needs;
}

const proteinCache = new WeakMap<RecipeIngredient[], string | null>();
export function proteinOf(recipe: PlanRecipe): string | null {
  const cached = proteinCache.get(recipe.ingredients);
  if (cached !== undefined) return cached;
  const found = needsOf(recipe).filter((n) => n.rule?.protein).map((n) => n.rule!.protein!);
  // Bacon in a chicken dish doesn't make it a pork night: take the first main meat, then beans.
  const main = found.find((p) => p !== 'beans') ?? found[0] ?? null;
  proteinCache.set(recipe.ingredients, main);
  return main;
}

const buyText = (p: Pack, count: number) => {
  const unit = count === 1 ? p.one : p.many;
  return `${count}${unit ? ` ${unit}` : ''}${p.detail ? ` (${p.detail})` : ''}`;
};
const amountText = (n: number, unit: [string, string]) => `${formatQuantityNumber(n) || '0'} ${n > 1.05 ? unit[1] : unit[0]}`.trim();

const ORDER: Record<ReviewStatus, number> = { leftover: 0, complete: 1, keeps: 2, unknown: 3, staple: 4 };

/** How well a total amount fits the packages it's sold in. Shared by the review and the optimizer. */
function judge(rule: PackageRule, amount: number, missing: number): { status: ReviewStatus; waste: number; amount: number; left: number; chosen: ReturnType<typeof choosePacks> | null } {
  if (rule.shelf === 'staple') return { status: 'staple', waste: 0, amount, left: 0, chosen: null };
  if (!rule.packs) return { status: amount > 0 ? 'complete' : 'unknown', waste: 0, amount, left: 0, chosen: null };
  // "Cilantro, for serving" has no amount: count it as a small one next to the measured uses.
  const total = amount + (missing * rule.packs[0].size) / 8;
  const chosen = choosePacks(rule.packs, total);
  if (amount === 0) return { status: 'unknown', waste: 0, amount: total, left: 0, chosen };
  const left = Math.max(0, chosen.total - total);
  const done = left / chosen.total <= 0.2 + 1e-9;
  return {
    status: done ? 'complete' : rule.shelf === 'fresh' ? 'leftover' : 'keeps',
    waste: done ? 0 : left / chosen.pack.size, amount: total, left, chosen,
  };
}

/** Only perishables really matter. The rest is just a tie-breaker. */
const SHELF_COST: Record<Shelf, number> = { fresh: 1, freezes: 0.1, keeps: 0.03, staple: 0 };

/**
 * What a set of dinners costs in shopping and leftovers (lower is better). The optimizer calls this
 * thousands of times, so it skips everything reviewPlan builds for display.
 */
export function groceryCost(recipes: PlanRecipe[], people: number): number {
  const totals = new Map<string, { rule: PackageRule | null; amount: number; missing: number }>();
  for (const r of recipes) {
    const scale = recipeScale(r.servings, people);
    for (const n of needsOf(r)) {
      let t = totals.get(n.key);
      if (!t) totals.set(n.key, (t = { rule: n.rule, amount: 0, missing: 0 }));
      if (n.amount === null) t.missing++;
      else t.amount += n.amount * scale;
    }
  }
  let cost = 0;
  for (const t of totals.values()) {
    if (!t.rule) {
      cost += 0.12;
      continue;
    }
    if (t.rule.shelf === 'staple') continue;
    const j = judge(t.rule, t.amount, t.missing);
    // Every extra thing to buy costs a little, so shared ingredients win.
    cost += (j.status === 'unknown' ? 0.12 : 0.08) + Math.min(1, j.waste) * SHELF_COST[t.rule.shelf];
  }
  return cost;
}

/** The "is everything used up?" check for a set of dinners, one line per thing to buy. */
export function reviewPlan(recipes: PlanRecipe[], people: number): ReviewLine[] {
  const groups = new Map<string, { need: Need; amount: number; missing: number; recipes: Set<string>; raw: Array<RecipeIngredient & { scale: number }> }>();
  for (const r of recipes) {
    const scale = recipeScale(r.servings, people);
    for (const need of needsOf(r)) {
      let g = groups.get(need.key);
      if (!g) groups.set(need.key, (g = { need, amount: 0, missing: 0, recipes: new Set(), raw: [] }));
      if (need.amount === null) g.missing++;
      else g.amount += need.amount * scale;
      g.recipes.add(r.title);
      g.raw.push({ ...need.ing, scale });
    }
  }

  const lines: ReviewLine[] = [];
  for (const [key, g] of groups) {
    const { rule, label } = g.need;
    const base = {
      key, label, recipes: [...g.recipes], shelf: rule?.shelf ?? null, search: rule?.search ?? label.toLowerCase(),
      category: classifyGroceryItem(label), used: '', left: '', waste: 0, buy: '',
    };
    if (rule?.shelf === 'staple') {
      lines.push({ ...base, status: 'staple' });
    } else if (!rule) {
      // Not in the package list: put the recipe's own amount on the grocery list.
      const [agg] = aggregateIngredients(
        g.raw.map((i) => ({ name: label, quantity: i.quantity === null ? null : i.quantity * i.scale, unit: i.unit }))
      );
      lines.push({ ...base, status: 'unknown', buy: agg?.quantity ?? '' });
    } else {
      const { status, waste, amount, left, chosen } = judge(rule, g.amount, g.missing);
      if (!chosen) {
        const lbs = Math.ceil((amount / 16) * 4 - 0.05) / 4;
        const buy = amount > 0 ? `${formatQuantityNumber(lbs)} ${lbs > 1 ? 'lbs' : 'lb'}` : '';
        lines.push({ ...base, status, buy, used: buy && `${buy}, by weight` });
        continue;
      }
      const buy = buyText(chosen.pack, chosen.count);
      if (status === 'unknown') {
        lines.push({ ...base, status, buy });
        continue;
      }
      const about = g.missing ? 'about ' : '';
      lines.push({
        ...base,
        status,
        buy,
        used: `${about}${formatQuantityNumber(Math.min(amount, chosen.total)) || '0'} of ${amountText(chosen.total, rule.unit)}`,
        left: status === 'complete' ? '' : `${about}${amountText(left, rule.unit)}`,
        waste,
      });
    }
  }
  return lines.sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.waste - a.waste || a.label.localeCompare(b.label));
}
