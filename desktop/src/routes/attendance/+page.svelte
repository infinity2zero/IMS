<script lang="ts">
  import DataTable from "$lib/components/DataTable.svelte";
  import { rupees } from "$lib/money";
  import {
    deleteEmployee,
    loadAttendanceDay,
    loadAttendanceMonth,
    loadEmployees,
    saveAttendanceDay,
    saveEmployee,
    type AttendanceRow,
    type Employee,
    type MonthAttendance,
  } from "$lib/queries";

  type Tab = "day" | "month" | "staff";
  const statuses = [
    ["PRESENT", "Present"],
    ["HALF_DAY", "Half day"],
    ["OVERTIME", "Overtime"],
    ["ABSENT", "Absent"],
    ["LEAVE", "Paid leave"],
  ];

  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  let tab = $state<Tab>("day");
  let day = $state(today);
  let month = $state(today.slice(0, 7));
  let rows = $state<(AttendanceRow & { dirty?: boolean })[]>([]);
  let monthRows = $state<MonthAttendance[]>([]);
  let staff = $state<Employee[]>([]);
  let error = $state("");
  let status = $state("");
  let editing = $state<Employee | null>(null);
  let rate = $state("");
  let shift = $state("8");

  function hours(minutes: number) {
    return (minutes / 60).toFixed(2).replace(/\.00$/, "");
  }
  function wagePaise(minutes: number, ratePaise: number) {
    return Math.trunc((minutes * ratePaise + 30) / 60);
  }
  function wage(row: AttendanceRow & { dirty?: boolean }) {
    if (row.saved && !row.dirty) return row.wage_paise;
    const minutes = row.status === "ABSENT" || row.status === "LEAVE" ? 0 : row.minutes;
    return wagePaise(minutes, row.hourly_rate_paise);
  }

  async function loadDay() {
    rows = await loadAttendanceDay(day);
  }
  async function loadMonth() {
    monthRows = await loadAttendanceMonth(month);
  }
  async function loadStaff() {
    staff = await loadEmployees();
  }

  $effect(() => {
    let active = true;
    const work = tab === "day" ? loadDay() : tab === "month" ? loadMonth() : loadStaff();
    work.catch(() => { if (active) error = "Attendance could not be loaded."; });
    return () => { active = false; };
  });

  function changeStatus(row: AttendanceRow & { dirty?: boolean }) {
    if (row.status === "ABSENT" || row.status === "LEAVE") row.minutes = 0;
    else if (row.status === "HALF_DAY") row.minutes = Math.round(row.shift_minutes / 2);
    else if (row.status === "PRESENT") row.minutes = row.shift_minutes;
    row.dirty = true;
    row.wage_paise = wage(row);
  }

  async function saveDay() {
    error = "";
    status = "";
    try {
      await saveAttendanceDay(day, rows.map((row) => ({
        employeeId: row.employee_id,
        status: row.status,
        minutes: row.status === "ABSENT" || row.status === "LEAVE" ? 0 : row.minutes,
        notes: row.notes,
      })));
      status = "Attendance saved.";
      await loadDay();
    } catch (cause) {
      error = typeof cause === "string" && cause.trim() ? cause : cause instanceof Error ? cause.message : "Attendance could not be saved.";
    }
  }

  function openStaff(row?: Employee) {
    editing = row ? { ...row } : { id: 0, name: "", designation: "", phone: "", hourly_rate_paise: 0, shift_minutes: 480, joining_date: day, status: "ACTIVE" };
    rate = row ? (row.hourly_rate_paise / 100).toFixed(2) : "";
    shift = row ? hours(row.shift_minutes) : "8";
    error = "";
  }

  async function saveStaff(event: SubmitEvent) {
    event.preventDefault();
    if (!editing) return;
    try {
      await saveEmployee({
        id: editing.id || undefined,
        name: editing.name,
        designation: editing.designation,
        phone: editing.phone,
        hourly_rate_paise: Math.round(Number(rate) * 100),
        shift_minutes: Math.round(Number(shift) * 60),
        joining_date: editing.joining_date,
        status: editing.status,
      });
      editing = null;
      await loadStaff();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "The employee could not be saved.";
    }
  }

  async function removeStaff(row: Record<string, unknown>) {
    error = "";
    try {
      await deleteEmployee(Number(row.id));
      await loadStaff();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "The employee could not be deleted.";
    }
  }

  const monthColumns = [
    { key: "name", header: "Employee", clip: true },
    { key: "present_days", header: "Present", align: "right" as const },
    { key: "half_days", header: "Half", align: "right" as const },
    { key: "overtime_days", header: "Overtime", align: "right" as const },
    { key: "absent_days", header: "Absent", align: "right" as const },
    { key: "leave_days", header: "Leave", align: "right" as const },
    { key: "hours", header: "Hours", align: "right" as const },
    { key: "wage", header: "Wage", align: "right" as const, mono: true },
  ];
  const staffColumns = [
    { key: "name", header: "Name", clip: true },
    { key: "designation", header: "Role", clip: true },
    { key: "phone", header: "Phone", mono: true },
    { key: "rate", header: "Rate", align: "right" as const, mono: true },
    { key: "shift", header: "Shift", align: "right" as const },
    { key: "status", header: "Status", chip: true },
  ];
  const dayWage = $derived(rows.reduce((sum, row) => sum + wage(row), 0));
</script>

<div class="page-head">
  <div>
    <h1>Attendance</h1>
    <p class="lead">Daily hours, the monthly wage, and the staff list.</p>
  </div>
  {#if tab === "staff"}<button class="btn primary" type="button" onclick={() => openStaff()}>Add employee</button>{/if}
  {#if tab === "day"}<button class="btn primary" type="button" onclick={saveDay} disabled={!rows.length}>Save day</button>{/if}
</div>

<div class="filters">
  <div class="tabs">
    <button class="tab" class:on={tab === "day"} type="button" onclick={() => (tab = "day")}>Day</button>
    <button class="tab" class:on={tab === "month"} type="button" onclick={() => (tab = "month")}>Month</button>
    <button class="tab" class:on={tab === "staff"} type="button" onclick={() => (tab = "staff")}>Staff</button>
  </div>
  {#if tab === "day"}<input type="date" aria-label="Attendance date" bind:value={day} onchange={loadDay} />{/if}
  {#if tab === "month"}<input type="month" aria-label="Attendance month" bind:value={month} onchange={loadMonth} />{/if}
</div>

{#if error}<p class="err" role="alert">{error}</p>{/if}
{#if status}<p class="lead" role="status">{status}</p>{/if}

{#if tab === "day"}
  <p class="lead">Day wage {rupees(dayWage)}</p>
  {#if rows.length === 0}
    <p class="empty">Add an employee on the Staff tab before marking attendance.</p>
  {:else}
    <div class="table-scroll">
      <table class="data">
        <thead><tr><th>Employee</th><th>Status</th><th>Hours</th><th>Wage</th><th>Note</th></tr></thead>
        <tbody>
          {#each rows as row (row.employee_id)}
            <tr>
              <td>{row.name}</td>
              <td>
                <select aria-label={`Status for ${row.name}`} bind:value={row.status} onchange={() => changeStatus(row)}>
                  {#each statuses as item}<option value={item[0]}>{item[1]}</option>{/each}
                </select>
              </td>
              <td><input aria-label={`Hours for ${row.name}`} inputmode="decimal" value={hours(row.minutes)} onchange={(event) => { row.minutes = Math.round(Number(event.currentTarget.value) * 60); row.dirty = true; row.wage_paise = wage(row); }} /></td>
              <td class="mono">{rupees(wage(row))}</td>
              <td><input aria-label={`Note for ${row.name}`} bind:value={row.notes} /></td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
{:else if tab === "month"}
  <DataTable columns={monthColumns} rows={monthRows.map((row) => ({ ...row, hours: hours(row.minutes), wage: rupees(row.wage_paise) }))} />
{:else}
  <DataTable columns={staffColumns} rows={staff.map((row) => ({ ...row, rate: rupees(row.hourly_rate_paise), shift: hours(row.shift_minutes) }))} onselect={(row) => openStaff(row as unknown as Employee)} ondelete={removeStaff} deleteLabel={(row) => `Delete ${row.name}`} />
{/if}

{#if editing}
  <div class="modal-back" role="presentation" onclick={() => (editing = null)}>
    <div class="modal" role="dialog" aria-label="Employee" tabindex="-1" onclick={(event) => event.stopPropagation()} onkeydown={(event) => { if (event.key === "Escape") editing = null; }}>
      <form class="form" onsubmit={saveStaff}>
        <h2>{editing.id ? "Edit employee" : "Add employee"}</h2>
        <label class="field">Name<input bind:value={editing.name} required /></label>
        <label class="field">Role<input bind:value={editing.designation} /></label>
        <label class="field">Phone<input bind:value={editing.phone} /></label>
        <label class="field">Hourly rate<input bind:value={rate} inputmode="decimal" required /></label>
        <label class="field">Shift hours<input bind:value={shift} inputmode="decimal" required /></label>
        <label class="field">Joining date<input type="date" bind:value={editing.joining_date} /></label>
        <label class="field">Status
          <select bind:value={editing.status}><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option></select>
        </label>
        <div class="form-actions">
          <button class="btn" type="button" onclick={() => (editing = null)}>Cancel</button>
          <button class="btn primary" type="submit">Save</button>
        </div>
      </form>
    </div>
  </div>
{/if}
