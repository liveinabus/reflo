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

export type ChoiceCriterion = {
  key: string;
  type: 'choice';
  label: string;
  options: readonly { id: string; label: string }[];
};

export type CriterionDefinition = IntegerCriterion | ChoiceCriterion;
type CriterionValue = string | number | null;
export type CriterionValues = Partial<Record<string, CriterionValue>>;

export type LocationList = {
  id: string;
  label: string;
  itemLabel: string;
  criteria: readonly CriterionDefinition[];
};

export const visitStatusCriterion: ChoiceCriterion = {
  key: 'visitStatus',
  type: 'choice',
  label: 'Visit status',
  options: [
    { id: 'shortlisted', label: 'Shortlisted' },
    { id: 'to-visit', label: 'To visit' },
    { id: 'visited', label: 'Visited' },
    { id: 'ruled-out', label: 'Ruled out' },
  ],
};

export const accessRoadCriterion: IntegerCriterion = {
  key: 'accessScore',
  type: 'bounded-integer',
  label: 'Access road',
  min: 0,
  max: 10,
  help: '0 means no access road. Leave blank if unknown.',
  unknownLabel: 'Access road unknown',
  valueLabels: { 0: '0/10 · No access road' },
};

export const housesList: LocationList = {
  id: 'houses',
  label: 'Houses',
  itemLabel: 'house',
  criteria: [accessRoadCriterion, visitStatusCriterion],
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

export function getChoiceOption(definition: ChoiceCriterion, value: CriterionValue | undefined) {
  return definition.options.find(({ id }) => id === value);
}

export function formatCriterion(definition: CriterionDefinition, value: CriterionValue | undefined) {
  if (definition.type === 'choice') {
    return getChoiceOption(definition, value)?.label ?? `${definition.label} unset`;
  }
  if (typeof value !== 'number') return definition.unknownLabel ?? `${definition.label} unknown`;
  return definition.valueLabels?.[value] ?? `${definition.label} · ${value}/${definition.max}`;
}
