export type IntegerCriterion = {
  key: string;
  type: 'bounded-integer';
  label: string;
  min: number;
  max: number;
  help?: string;
  unknownLabel?: string;
  valueLabels?: Readonly<Record<number, string>>;
};

export type CriterionDefinition = IntegerCriterion;
export type CriterionValues = Record<string, number | null>;

export type LocationList = {
  id: string;
  label: string;
  itemLabel: string;
  criteria: readonly CriterionDefinition[];
};

export const housesList: LocationList = {
  id: 'houses',
  label: 'Houses',
  itemLabel: 'house',
  criteria: [{
    key: 'accessScore',
    type: 'bounded-integer',
    label: 'Access road',
    min: 0,
    max: 10,
    help: '0 means no access road. Leave blank if unknown.',
    unknownLabel: 'Access road unknown',
    valueLabels: { 0: '0/10 · No access road' },
  }],
};

export function parseIntegerCriterion(definition: IntegerCriterion, input: string): number | null | undefined {
  const text = input.trim();
  if (!text) return null;
  const value = Number(text);
  if (!/^-?\d+$/.test(text) || !Number.isSafeInteger(value) || value < definition.min || value > definition.max) {
    return undefined;
  }
  return value;
}

export function formatCriterion(definition: CriterionDefinition, value: number | null | undefined) {
  if (value == null) return definition.unknownLabel ?? `${definition.label} unknown`;
  return definition.valueLabels?.[value] ?? `${definition.label} · ${value}/${definition.max}`;
}
