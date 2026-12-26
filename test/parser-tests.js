import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  parseItem,
  ParseError,
} from '../dist/index.js';

describe('parser', () => {

  describe('Display Strings', () => {

    it('should fail on characters outside of the ASCII range', () => {
      // These used to be cut down to their low byte, so "Ł" (U+0141)
      // parsed as "A" and "Ā" (U+0100) as a NUL character.
      for (const input of ['%"Ł"', '%"aŁb"', '%"Ā"', '%"€"', '%"😀"']) {
        assert.throws(() => parseItem(input), ParseError, input);
      }
    });

  });

});
