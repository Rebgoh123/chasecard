import { gradeLabel, holdingValue, isPending, isSold, money, stampLabel } from './cards.mjs';

export const MAX_TEMPLATE = 1000;
const price = card => isSold(card) || isPending(card) ? card.sold : holdingValue(card);
/** Details a message can include. What the card cost, its profit and your notes are left out on purpose. */
export const MESSAGE_FIELDS = {
  name: { label: 'Card name', value: card => card.name },
  grade: { label: 'Grade', value: gradeLabel },
  set: { label: 'Set', value: card => card.set },
  number: { label: 'Card number', value: card => card.number && `#${card.number}` },
  finish: { label: 'Finish', value: card => [card.finish === 'Normal' ? '' : card.finish, stampLabel(card)].filter(Boolean).join(', ') },
  language: { label: 'Language', value: card => card.language },
  condition: { label: 'Condition', value: card => card.condition },
  quantity: { label: 'Quantity', value: card => card.quantity > 1 ? String(card.quantity) : '' },
  price: { label: 'Price', value: card => price(card) === null ? '' : money(price(card)) },
};
export const DEFAULT_TEMPLATE = `Hi! Here are the card details:

*{name}*
Grade: {grade}
Set: {set} {number}
Finish: {finish}
Language: {language}
Condition: {condition}
Quantity: {quantity}
Price: {price}`;

/** Fill in a template. A line is left out when none of its details are known for this card. */
export function cardMessage(card, template) {
  const lines = (template?.trim() || DEFAULT_TEMPLATE).split(/\r?\n/).flatMap(line => {
    let fields = 0, filled = 0;
    // One pass, so braces inside a card's own details stay as they are.
    const text = line.replace(/\{([a-z]+)\}/g, (match, key) => {
      if (!Object.hasOwn(MESSAGE_FIELDS, key)) return match;
      const value = MESSAGE_FIELDS[key].value(card) || '';
      fields++; if (value) filled++;
      return value;
    });
    return fields && !filled ? [] : [fields ? text.replace(/\(\s*\)/g, '').replace(/ {2,}/g, ' ').replace(/ +([.,!?])/g, '$1').trim() : text];
  });
  return lines.join('\n').trim();
}
