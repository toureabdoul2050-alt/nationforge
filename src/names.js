// Place-name generator. Names are assembled from roots and endings, and react
// to geography: harbours get "Port" or "Haven", river crossings get "-ford" or
// "Falls", mining camps get "Gulch".

const ROOTS = [
  'Ash', 'Bel', 'Bran', 'Cal', 'Car', 'Clar', 'Dal', 'Dun', 'El', 'Fair', 'Glen', 'Gran', 'Hal', 'Har',
  'Kel', 'Kin', 'Lan', 'Lor', 'Mar', 'Mer', 'Nor', 'Oak', 'Pel', 'Ral', 'Red', 'Sal', 'Sel', 'Stan',
  'Sum', 'Tal', 'Ter', 'Val', 'Ver', 'War', 'Wes', 'Wil', 'Win', 'Yar', 'Ard', 'Bev', 'Cor', 'Dor',
  'Esk', 'Fen', 'Gal', 'Hav', 'Jas', 'Ken', 'Lin', 'Mon', 'Nel', 'Pen', 'Quin', 'Ros', 'Sav', 'Tor',
  'Vin', 'Alb', 'Bram', 'Cres', 'Dov', 'Ever', 'Fal', 'Gil', 'Hol', 'Lam', 'Mil', 'Mor', 'Ost',
  'Ply', 'Rid', 'Sher', 'Thorn', 'Wal', 'Amb', 'Brix', 'Cam', 'Del', 'Elm', 'Lex', 'Mad', 'Nat',
];
const MID = ['', '', '', 'a', 'e', 'i', 'o', 'en', 'er', 'an', 'ing'];
const CITY_END = [
  'ton', 'ford', 'wood', 'field', 'dale', 'more', 'burn', 'ley', 'den', 'well', 'by', 'mont', 'ridge',
  'vale', 'brook', 'stead', 'ham', 'wick', 'ston', 'bury', 'ville', 'view', 'crest', 'ra', 'na', 'sa',
];
const STATE_END = ['ia', 'ana', 'ota', 'ado', 'ona', 'essa', 'oma', 'aska', 'ming', 'ware', 'ois', 'igan', 'ina', 'ont', 'aria', 'ada'];
const NATION_END = ['ia', 'ica', 'ora', 'and', 'ania', 'esia'];

const tidy = (s) => s.replace(/(.)\1\1+/g, '$1$1').replace(/([aeiou])([aeiou])([aeiou])/g, '$1$3');

export class NameGen {
  constructor(rng) {
    this.rng = rng;
    this.used = new Set();
  }

  base(endings) {
    const r = this.rng;
    return tidy(r.pick(ROOTS) + r.pick(MID) + r.pick(endings));
  }

  stem() {
    const r = this.rng;
    const root = r.pick(ROOTS);
    return r.chance(0.5) ? root : tidy(root + r.pick(['en', 'er', 'an', 'or', 'il', 'on']));
  }

  unique(make) {
    for (let k = 0; k < 60; k++) {
      const n = make();
      if (n.length <= 18 && !this.used.has(n)) { this.used.add(n); return n; }
    }
    const n = make() + ' ' + (this.used.size + 1);
    this.used.add(n);
    return n;
  }

  city(ctx = {}) {
    const r = this.rng;
    return this.unique(() => {
      const b = this.base(CITY_END);
      const s = this.stem();
      if (ctx.mining) return r.pick([`${s} Gulch`, `${s} City`, `Silver ${s}`, `${s} Creek`, `Goldfield`]);
      if (ctx.coastal && r.chance(0.4)) return r.pick([`Port ${s}`, `${s} Haven`, `${s} Bay`, `${s}mouth`, `${s} Harbor`]);
      if (ctx.river && r.chance(0.25)) return r.pick([`${s}ford`, `${s} Falls`, `${s} Crossing`, `${s}bridge`, `${s} Rapids`]);
      if (ctx.hills && r.chance(0.35)) return r.pick([`${s} Ridge`, `Mount ${s}`, `${s} Heights`, `${s} Pass`]);
      if (ctx.frontier && r.chance(0.2)) return r.pick([`Fort ${s}`, `${s} Station`, `${s} Junction`]);
      if (ctx.colonial && r.chance(0.3)) return `New ${b}`;
      return r.chance(0.02) ? `${s} Springs` : b;
    });
  }

  state(colonial) {
    const r = this.rng;
    return this.unique(() => {
      if (colonial && r.chance(0.35)) return `New ${this.base(CITY_END)}`;
      return tidy(this.stem().replace(/[aeiou]$/, '') + r.pick(STATE_END));
    });
  }

  nation() {
    const r = this.rng;
    const land = tidy(this.stem().replace(/[aeiou]$/, '') + r.pick(NATION_END));
    return r.pick([
      `United Provinces of ${land}`,
      `Federal Republic of ${land}`,
      `Commonwealth of ${land}`,
      `United States of ${land}`,
      `${land} Union`,
    ]);
  }
}
