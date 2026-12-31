import type { Recipe } from './types.js';

/**
 * "Kid friendly": dinners a toddler can manage with fingers or a fork. Leaves out what needs a
 * spoon (soups, stews, chili) and what's plainly spicy, judged by the recipe's name, tags and steps.
 */

// A dish that only borrows the word: "chili-lime chicken", "sweet chili salmon", "soup mix".
const NOT_SOUP =
  /\b(?:sweet|green|red) chil(?:i|e|li)e?s?(?= \w)|\bchil(?:i|e|li)e?s?[- ](?:lime|garlic|powder|flakes?|oil|crisp|sauce|glazed?|rubbed|dogs?|mac|cheese|relleno)\b|\bsoup (?:mix|casserole)\b|\b(?:no|not|without|canned) soup\b|\bramen (?:noodle )?(?:stir[- ]fry|salad|burgers?)\b/g;
const SOUP =
  /\b(?:soups?|stews?|chowders?|bisques?|broths?|brothy|gumbo|chil(?:i|li)s?|chile verde|ramen|pho|po[sz]ole|menudo|minestrone|gazpacho|laksa|tom yum|cioppino|bouillabaisse|pasta e fagioli|zuppa|wonton soup|chicken (?:and|&|n) dumplings|congee|porridge)\b/;
const LADLED = /\bladle\b[^.]*\bbowls?\b|\bsoup bowls?\b/;

const NOT_SPICY = /\b(?:not|non|less|without being)[- ](?:too )?spicy\b|\bbuffalo mozzarella\b/g;
const SPICY =
  /\b(?:spicy|fiery|extra hot|nashville hot|hot honey|firecracker|jalape[nñ]os?|habaneros?|serrano peppers?|sriracha|buffalo|gochujang|harissa|vindaloo|jerk|kung pao|(?:szechuan|sichuan)|diavolo|diablo|arrabbiata|cajun)\b/;
const HOT_INGREDIENT = /\b(?:habaneros?|scotch bonnets?|ghost peppers?|thai chil(?:i|e|li)e?s?|bird'?s?[- ]eye)\b/;

export type KidProblem = 'spoon' | 'spicy';

/** True for "soup", "beef stew", "chili": things Kid friendly leaves out. */
export const isSoupy = (text: string) => SOUP.test(text.toLowerCase().replace(NOT_SOUP, ' '));

/** Why a recipe isn't kid friendly, or null when it's fine. */
export function kidProblem(recipe: Pick<Recipe, 'title' | 'tags' | 'ingredients' | 'instructions'>): KidProblem | null {
  const labels = [recipe.title, ...recipe.tags];
  if (labels.some(isSoupy) || LADLED.test(recipe.instructions.join(' ').toLowerCase())) return 'spoon';
  if (labels.some((l) => SPICY.test(l.toLowerCase().replace(NOT_SPICY, ' ')))) return 'spicy';
  if (recipe.ingredients.some((i) => HOT_INGREDIENT.test(i.name.toLowerCase()))) return 'spicy';
  return null;
}
