/// <reference types="node" />
/**
 * Run with `npm test`. What the map says about a shop: its neighbourhood,
 * how far it is, its kind, and its first free time.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { areaOf, farWords, kindWords, lookOf, pinFree, rowFree } from "./look.ts";
import type { AreaBusiness } from "../../lib/api/discovery";

test("the neighbourhood is the part of the address before the city", () => {
  // Google ends an address with the state and PIN, and the country. Taking the
  // second last part blindly gave "Maharashtra 411038" on every row.
  assert.equal(areaOf("Shop 4, Sukhsagar Complex, Karve Road, Kothrud, Pune, Maharashtra 411038, India"), "Kothrud");
  assert.equal(areaOf("Colaba Causeway, Colaba, Mumbai, Maharashtra 400005"), "Colaba");
  assert.equal(areaOf("Kothrud, Pune"), "Kothrud");
  assert.equal(areaOf("Karve Road"), "Karve Road");
  assert.equal(areaOf(""), "");
});

test("distances read the way a person says them", () => {
  assert.equal(farWords(430), "450 m");
  assert.equal(farWords(20), "50 m");
  assert.equal(farWords(1380), "1.4 km");
  assert.equal(farWords(12_400), "12 km");
});

test("a dentist and a pharmacy get their own pins inside their kinds", () => {
  assert.deepEqual(lookOf("clinic", "Dental clinic"), { cls: "dental", icon: "dental", chip: "chipClinics" });
  assert.deepEqual(lookOf("shop", "Pharmacy"), { cls: "clinic", icon: "pharmacy", chip: "chipShops" });
  assert.equal(lookOf("salon", "Hair salon").cls, "salon");
  assert.equal(lookOf("", "Book store").cls, "shop");
});

test("a restaurant offers a table, everyone else a free time", () => {
  const shop = (kind: string, free: string[]) => ({ kind, free, category: "" }) as unknown as AreaBusiness;
  assert.equal(pinFree("en", shop("restaurant", ["2026-12-28T19:30:00"])), "Table 7:30 PM");
  assert.equal(rowFree("en", shop("restaurant", ["2026-12-28T19:30:00"])), "Tables free from 7:30 PM");
  assert.equal(pinFree("en", shop("clinic", ["2026-12-28T17:30:00"])), "Free 5:30 PM");
  assert.equal(rowFree("en", shop("clinic", ["2026-12-28T17:30:00"])), "Free at 5:30 PM");
  assert.equal(pinFree("en", shop("clinic", [])), "");
});

test("a Google place type that is not a kind of business is not shown as one", () => {
  // Seen on an owner's page: "Building, Chedda Nagar" under the name.
  assert.equal(kindWords({ category: "building" }), "");
  assert.equal(kindWords({ category: "point_of_interest" }), "");
  assert.equal(kindWords({ category: "dental_clinic" }), "Dental clinic");
  assert.equal(kindWords({ category: "Acupressure clinic" }), "Acupressure clinic");
});

