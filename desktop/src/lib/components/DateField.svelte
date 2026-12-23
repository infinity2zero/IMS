<script lang="ts">
  import { DatePicker } from "bits-ui";
  import type { DateValue } from "@internationalized/date";
  import CalendarDays from "@lucide/svelte/icons/calendar-days";
  import ChevronLeft from "@lucide/svelte/icons/chevron-left";
  import ChevronRight from "@lucide/svelte/icons/chevron-right";

  let { label, value = $bindable(), disabled = false, required = false }: {
    label: string;
    value: DateValue | undefined;
    disabled?: boolean;
    required?: boolean;
  } = $props();
</script>

<DatePicker.Root
  bind:value
  {disabled}
  {required}
  locale="en-IN"
  granularity="day"
  weekdayFormat="short"
  calendarLabel={`${label} calendar`}
  preventDeselect
  disableDaysOutsideMonth
  initialFocus
>
  <div class="date-field">
    <DatePicker.Label class="date-label">{label}</DatePicker.Label>
    <DatePicker.Input class="date-control">
      {#snippet children({ segments })}
        {#each segments as { part, value: text }, index (`${part}-${index}`)}
          <DatePicker.Segment {part} class="date-segment">{text}</DatePicker.Segment>
        {/each}
        <DatePicker.Trigger type="button" class="calendar-trigger" aria-label={`Open ${label.toLowerCase()} calendar`}>
          <CalendarDays size={16} aria-hidden="true" />
        </DatePicker.Trigger>
      {/snippet}
    </DatePicker.Input>
  </div>
  <DatePicker.Portal>
    <DatePicker.Content class="date-popover" strategy="fixed" align="start" sideOffset={4} collisionPadding={8}>
      <DatePicker.Calendar>
        {#snippet children({ months, weekdays })}
          <DatePicker.Header class="calendar-header">
            <DatePicker.PrevButton type="button" class="calendar-nav" aria-label="Previous month">
              <ChevronLeft size={16} aria-hidden="true" />
            </DatePicker.PrevButton>
            <DatePicker.Heading />
            <DatePicker.NextButton type="button" class="calendar-nav" aria-label="Next month">
              <ChevronRight size={16} aria-hidden="true" />
            </DatePicker.NextButton>
          </DatePicker.Header>
          {#each months as month (month.value.toString())}
            <DatePicker.Grid class="calendar-grid">
              <DatePicker.GridHead>
                <DatePicker.GridRow>
                  {#each weekdays as weekday (weekday)}
                    <DatePicker.HeadCell>{weekday}</DatePicker.HeadCell>
                  {/each}
                </DatePicker.GridRow>
              </DatePicker.GridHead>
              <DatePicker.GridBody>
                {#each month.weeks as week (week[0].toString())}
                  <DatePicker.GridRow>
                    {#each week as date (date.toString())}
                      <DatePicker.Cell {date} month={month.value}>
                        <DatePicker.Day class="calendar-day">{date.day}</DatePicker.Day>
                      </DatePicker.Cell>
                    {/each}
                  </DatePicker.GridRow>
                {/each}
              </DatePicker.GridBody>
            </DatePicker.Grid>
          {/each}
        {/snippet}
      </DatePicker.Calendar>
    </DatePicker.Content>
  </DatePicker.Portal>
</DatePicker.Root>

<style>
  .date-field { display: grid; gap: 4px; min-width: 0; }
  .date-field :global(.date-label) { color: var(--muted); font-size: 11px; }
  .date-field :global(.date-control) {
    display: flex; align-items: center; min-width: 0; width: 100%; padding: 0 4px 0 8px;
    height: var(--control-height, 34px); border: 1px solid var(--line); border-radius: var(--control-radius, 6px);
    background: var(--field-bg, var(--bg)); color: var(--ink);
  }
  .date-field :global(.date-control:focus-within) { outline: 1px solid var(--brand); outline-offset: -1px; }
  .date-field :global(.date-control[data-disabled]) { opacity: .65; }
  .date-field :global(.date-segment) { padding: 2px; border-radius: 4px; white-space: pre; }
  .date-field :global(.date-segment:focus) {
    outline: none; background: color-mix(in srgb, var(--brand) 16%, var(--surface));
  }
  .date-field :global(.calendar-trigger),
  :global(.date-popover .calendar-nav) {
    display: grid; place-items: center; width: 26px; height: 26px; padding: 0;
    border: 0; border-radius: 4px; background: transparent; color: var(--muted);
  }
  .date-field :global(.calendar-trigger) { margin-left: auto; flex: none; }
  .date-field :global(.calendar-trigger:hover:not(:disabled)),
  :global(.date-popover .calendar-nav:hover:not(:disabled)) { color: var(--brand); }
  .date-field :global(.calendar-trigger:focus-visible),
  :global(.date-popover .calendar-nav:focus-visible),
  :global(.date-popover .calendar-day:focus-visible) { outline: 1px solid var(--brand); outline-offset: -1px; }
  :global([data-popover-content].date-popover) {
    z-index: 40; padding: 8px; overflow: auto; outline: none;
    max-height: var(--bits-popover-content-available-height, calc(100dvh - 16px));
    max-width: var(--bits-popover-content-available-width, calc(100vw - 16px));
    border: 1px solid var(--line); border-radius: var(--control-radius, 6px);
    background: var(--surface); color: var(--ink); box-shadow: var(--shadow);
  }
  :global(.date-popover .calendar-header) {
    display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 4px; font-weight: 600;
  }
  :global(.date-popover .calendar-grid) { border-spacing: 1px; text-align: center; }
  :global(.date-popover .calendar-grid th) { color: var(--muted); font-size: 10px; font-weight: 500; }
  :global(.date-popover .calendar-day) {
    display: grid; place-items: center; width: 29px; height: 29px; padding: 0;
    border: 1px solid transparent; border-radius: 4px; background: transparent; cursor: pointer;
  }
  :global(.date-popover .calendar-day[data-today]) { border-color: var(--brand); }
  :global(.date-popover .calendar-day[data-disabled]) { opacity: .35; cursor: default; }
  :global(.date-popover .calendar-day:hover:not([data-disabled]):not([data-selected])) {
    background: color-mix(in srgb, var(--brand) 14%, var(--surface));
  }
  :global(.date-popover .calendar-day[data-selected]) { background: var(--brand); color: var(--brand-ink); }
</style>
