import { describe, expect, it } from "vitest";
import type { Job, ModelInfo, ModelsStatus } from "./api";
import { formatRemaining, isActive, modelStates, remainingSeconds, shouldOffer } from "./models";

const m = (key: ModelInfo["key"], present: boolean): ModelInfo => ({
  key,
  label: key,
  size: 1,
  present,
});
const job = (state: Job["state"]): Job => ({
  id: "j",
  source: "Modelli AI",
  kind: "modelli",
  state,
  step: "",
  progress: 0,
  song_id: null,
  error: null,
});
const status = (missing: number, j: Job | null = null): ModelsStatus => ({
  models: [],
  missing_bytes: missing,
  free_bytes: 1e12,
  job: j,
});

describe("modelli AI", () => {
  it("propone lo scaricamento solo nell'app impacchettata, una volta", () => {
    expect(shouldOffer("installed", status(100), false)).toBe(true);
    expect(shouldOffer("portable", status(100), false)).toBe(true);
    expect(shouldOffer("dev", status(100), false)).toBe(false);
    expect(shouldOffer(undefined, status(100), false)).toBe(false);
    expect(shouldOffer("installed", status(0), false)).toBe(false);
    expect(shouldOffer("installed", status(100), true)).toBe(false);
    // the app was reloaded during the first download: show it again
    expect(shouldOffer("installed", status(0, job("in_corso")), false)).toBe(true);
  });

  it("indica quale modello si sta scaricando", () => {
    const list = [m("separazione", true), m("battute", false), m("testi", false)];
    expect(modelStates(list, true)).toEqual({
      separazione: "pronto",
      battute: "in corso",
      testi: "in attesa",
    });
    expect(modelStates(list, false)).toEqual({
      separazione: "pronto",
      battute: "in attesa",
      testi: "in attesa",
    });
  });

  it("riconosce un lavoro attivo", () => {
    expect(isActive(job("in_coda"))).toBe(true);
    expect(isActive(job("in_corso"))).toBe(true);
    expect(isActive(job("errore"))).toBe(false);
    expect(isActive(null)).toBe(false);
  });

  it("stima il tempo che manca", () => {
    expect(remainingSeconds({ t: 0, p: 0 }, { t: 1, p: 0.5 })).toBeNull(); // too early
    expect(remainingSeconds({ t: 0, p: 0.1 }, { t: 10, p: 0.105 })).toBeNull();
    expect(remainingSeconds({ t: 0, p: 0 }, { t: 30, p: 0.25 })).toBeCloseTo(90);
    expect(formatRemaining(null)).toBe("in calcolo");
    expect(formatRemaining(45)).toBe("meno di un minuto");
    expect(formatRemaining(80)).toBe("circa 1 minuto");
    expect(formatRemaining(300)).toBe("circa 5 minuti");
  });
});
