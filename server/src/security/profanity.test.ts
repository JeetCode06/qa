import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { censorProfanity, containsProfanity } from "@quiz/shared";

describe("profanity filter", () => {
  test("catches plain and disguised profanity", () => {
    for (const text of [
      "fuck", "FUCK", "Fück", "5h1t", "sh1t", "$hit", "a$$", "fuuuuck", "shiiiit", "asss",
      "bitches", "fucking hell", "motherfucker", "fuckface", "f u c k", "f.u.c.k", "s-h-i-t", "what the fuck!!",
      "chutiya", "bhenchod",
    ]) {
      assert.ok(containsProfanity(text), `should catch "${text}"`);
    }
  });

  test("leaves innocent words alone", () => {
    for (const text of [
      "class", "assess", "assume", "grass", "bass", "Scunthorpe", "as", "hello there", "cocktail",
      "Dickens", "therapist", "passion", "shiitake", "a b c", "I am fine", "brass band", "Hancock",
      "Satrajit", "ice cream", "Chodankar",
    ]) {
      assert.ok(!containsProfanity(text), `should allow "${text}"`);
    }
  });

  test("censors only the bad words, keeping the rest and the length", () => {
    assert.equal(censorProfanity("what the fuck is this"), "what the **** is this");
    assert.equal(censorProfanity("f u c k off"), "* * * * off");
    assert.equal(censorProfanity("nice drawing"), "nice drawing");
    assert.equal(censorProfanity("sh1t!").length, 5);
  });

});
