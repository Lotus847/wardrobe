'use client';

// Climate <Select> island (Part 9 / ST1). The shadcn/Radix Select does not emit a
// native form value, so it mirrors its choice into a hidden input under the given
// `name` that the savePreferences server action reads. Two of these drive
// home_climate / school_climate (climate_zone enum).
import * as React from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { ClimateZone } from '@/lib/queries';

const ZONES: { value: ClimateZone; label: string }[] = [
  { value: 'chicago_cold', label: 'Chicago (cold)' },
  { value: 'miami_warm', label: 'Miami (warm)' },
  { value: 'all_climate', label: 'All-climate' },
];

export function ClimateSelect({
  name,
  defaultValue,
}: {
  name: string;
  defaultValue: ClimateZone;
}) {
  const [value, setValue] = React.useState<ClimateZone>(defaultValue);
  return (
    <>
      <input type="hidden" name={name} value={value} />
      <Select value={value} onValueChange={(v) => setValue(v as ClimateZone)}>
        <SelectTrigger className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {ZONES.map((z) => (
            <SelectItem key={z.value} value={z.value}>
              {z.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}

export default ClimateSelect;
