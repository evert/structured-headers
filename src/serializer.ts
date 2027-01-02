import {
  BareItem,
  Dictionary,
  DictionaryObject,
  InnerList,
  Item,
  List,
  Parameters,
} from './types.js';

import { Token } from './token.js';

import { isAscii, isInnerList, isValidKeyStr, arrayBufferToBase64 } from './util.js';
import { DisplayString } from './displaystring.js';

export class SerializeError extends Error {}

export function serializeList(input: List): string {
  return input
    .map((value) => {
      if (isInnerList(value)) {
        return serializeInnerList(value);
      } else {
        return serializeItem(value);
      }
    })
    .join(', ');
}

export function serializeDictionary(input: Dictionary | DictionaryObject): string {
  const entries: Iterable<[string, BareItem | Item | InnerList]> =
    input instanceof Map ? input.entries() : Object.entries(input);

  return Array.from(entries)
    .map(([key, entry]) => {
      const keyStr = serializeKey(key);

      if (Array.isArray(entry)) {
        if (entry[0] === true) {
          return keyStr + serializeParameters(entry[1]);
        } else {
          if (isInnerList(entry)) {
            return keyStr + '=' + serializeInnerList(entry);
          } else {
            return keyStr + '=' + serializeItem(entry);
          }
        }
      } else {
        if (entry === true) {
          return keyStr;
        } else {
          return keyStr + '=' + serializeBareItem(entry);
        }
      }
    })
    .join(', ');
}

/**
 * Serialize a Structured Fields Item.
 *
 * An Item is a standalone value like a string, number of date, followed by
 * an optional set of parameters.
 *
 * You can either pass the value in the first argument and parameters in the second, or pass both as a tuple. The later exists for symmetry with parseItem.
 */
export function serializeItem(input: Item): string;
export function serializeItem(input: BareItem, params?: Parameters): string;
export function serializeItem(input: Item | BareItem, params?: Parameters): string {
  if (Array.isArray(input)) {
    return serializeBareItem(input[0]) + serializeParameters(input[1]);
  } else {
    return serializeBareItem(input) + (params ? serializeParameters(params) : '');
  }
}

export function serializeInnerList(input: InnerList): string {
  return `(${input[0].map((value) => serializeItem(value)).join(' ')})${serializeParameters(input[1])}`;
}

export function serializeBareItem(input: BareItem): string {
  if (typeof input === 'number') {
    if (Number.isInteger(input)) {
      return serializeInteger(input);
    }
    return serializeDecimal(input);
  }
  if (typeof input === 'string') {
    return serializeString(input);
  }
  if (input instanceof Token) {
    return serializeToken(input);
  }
  if (input instanceof ArrayBuffer || ArrayBuffer.isView(input)) {
    return serializeByteSequence(input);
  }
  if (input instanceof DisplayString) {
    return serializeDisplayString(input);
  }
  if (input instanceof Date) {
    return serializeDate(input);
  }
  if (typeof input === 'boolean') {
    return serializeBoolean(input);
  }
  throw new SerializeError(`Cannot serialize values of type ${typeof input}`);
}

export function serializeInteger(input: number): string {
  if (input < -999_999_999_999_999 || input > 999_999_999_999_999) {
    throw new SerializeError(
      'Structured headers can only encode integers in the range range of -999,999,999,999,999 to 999,999,999,999,999 inclusive',
    );
  }
  return input.toString();
}

/**
 * Rounds to 3 fractional digits, with ties to even, working on the shortest
 * decimal form of the number rather than on its exact binary value.
 *
 * toFixed() would round 0.0025 up (the double is slightly above) and always
 * breaks ties upwards.
 */
function roundDecimal(input: number): string {
  const abs = Math.abs(input);
  if (abs >= 1e21) {
    // Too many digits anyway, serializeDecimal() rejects it.
    return input.toFixed(3);
  }
  const text = abs.toString();
  if (text.includes('e')) {
    // Smaller than 1e-6, so it rounds to zero.
    return '0.000';
  }
  const [whole, fraction = ''] = text.split('.');
  if (whole.length > 12) {
    return whole + '.000';
  }
  // At most 15 digits, so this is exact.
  let scaled = Number(whole + fraction.slice(0, 3).padEnd(3, '0'));
  const rest = fraction.slice(3);
  if (rest !== '') {
    const aboveHalf = rest[0] > '5' || (rest[0] === '5' && /[1-9]/.test(rest.slice(1)));
    const tie = rest[0] === '5' && !aboveHalf;
    if (aboveHalf || (tie && scaled % 2 === 1)) {
      scaled += 1;
    }
  }
  const digits = scaled.toString().padStart(4, '0');
  // A negative number that rounds to zero is written without a sign.
  const sign = input < 0 && scaled !== 0 ? '-' : '';
  return sign + digits.slice(0, -3) + '.' + digits.slice(-3);
}

export function serializeDecimal(input: number): string {
  if (!Number.isFinite(input)) {
    throw new SerializeError('Non-finite numbers cannot be serialized as decimals');
  }
  const out = roundDecimal(input).replace(/0+$/, '');
  const signifantDigits = out.split('.')[0].replace('-', '').length;

  if (signifantDigits > 12) {
    throw new SerializeError(
      'Fractional numbers are not allowed to have more than 12 significant digits before the decimal point',
    );
  }
  // A decimal must have at least one fractional digit.
  return out.endsWith('.') ? out + '0' : out;
}

export function serializeString(input: string): string {
  if (!isAscii(input)) {
    throw new SerializeError('Only ASCII strings may be serialized');
  }
  return `"${input.replace(/("|\\)/g, (v) => '\\' + v)}"`;
}

export function serializeDisplayString(input: DisplayString): string {
  let out = '%"';
  const textEncoder = new TextEncoder();
  for (const char of textEncoder.encode(input.toString())) {
    if (
      char === 0x25 || // %
      char === 0x22 || // "
      char <= 0x1f ||
      char >= 0x7f
    ) {
      out += '%' + char.toString(16).padStart(2, '0');
    } else {
      out += String.fromCharCode(char);
    }
  }
  return out + '"';
}

export function serializeBoolean(input: boolean): string {
  return input ? '?1' : '?0';
}

export function serializeByteSequence(input: BufferSource): string {
  return `:${arrayBufferToBase64(input)}:`;
}

export function serializeToken(input: Token): string {
  return input.toString();
}

export function serializeDate(input: Date): string {
  const seconds = Math.floor(input.getTime() / 1000);
  if (Number.isNaN(seconds)) {
    throw new SerializeError('An invalid Date cannot be serialized');
  }
  return '@' + seconds;
}

export function serializeParameters(input: Parameters): string {
  return Array.from(input)
    .map(([key, value]) => {
      let out = ';' + serializeKey(key);
      if (value !== true) {
        out += '=' + serializeBareItem(value);
      }
      return out;
    })
    .join('');
}

export function serializeKey(input: string): string {
  if (!isValidKeyStr(input)) {
    throw new SerializeError(
      'Keys in dictionaries must only contain lowercase letter, numbers, _-*. and must start with a letter or *',
    );
  }
  return input;
}
