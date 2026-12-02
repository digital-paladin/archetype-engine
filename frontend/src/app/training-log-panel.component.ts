import { Component, Input, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { environment } from '../environments/environment';
import {
  CircuitBlock,
  ExerciseBlock,
  FinisherBlock,
  PerSetField,
  RetestBlock,
  SAMPLE_TEMPLATE_KEY,
  TrainingBlock,
  TrainingDefinition,
  TrainingResponses,
  addBlock,
  blankCircuit,
  blankExercise,
  blankFinisher,
  blankRetest,
  emptyResponses,
  formatPrescription,
  isThursday,
  moveBlock,
  newLocalId,
  parseDefinition,
  parseResponses,
  reconcileResponses,
  removeBlock,
  renderSession,
  reorderBlocks,
  sampleDefinition,
  setExerciseField,
  setPainSites,
  setPrescriptionType,
  suggestTemplate,
  updateExercise,
} from '../../../backend/src/domain/trainingTemplate';

interface ApiTemplate {
  id: string;
  idempotencyKey: string;
  source: 'agent' | 'user';
  lineageKey: string;
  forkedFromId: string | null;
  sessionDate: string | null;
  definition: TrainingDefinition;
  createdAt: string;
  updatedAt: string;
}

interface ApiSample {
  key: string;
  source: 'sample';
  definition: TrainingDefinition;
}

interface ApiLog {
  id: string;
  templateId: string | null;
  templateKey: string;
  idempotencyKey: string;
  sessionDate: string;
  status: 'draft' | 'submitted';
  definition: TrainingDefinition;
  responses: TrainingResponses;
  plainText: string;
  updatedAt: string;
}

interface ListResponse {
  success: boolean;
  thursdayRestDay: boolean;
  samples: ApiSample[];
  templates: ApiTemplate[];
  logs: ApiLog[];
}

interface LocalDraft {
  savedAt: string;
  templateKey: string;
  templateId: string | null;
  parentKey: string;
  source: 'agent' | 'user' | 'sample';
  sessionDate: string;
  definition: TrainingDefinition;
  responses: TrainingResponses;
  mode: 'log' | 'edit';
  createKey: string | null;
}

type WorkingSource = 'agent' | 'user' | 'sample';

function localToday(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

function draftKey(date: string): string {
  return `training-session-draft:v1:${date}`;
}

@Component({
  selector: 'app-training-log-panel',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <section class="train" data-testid="training-log">
      <header class="train-head">
        <h3>Training log</h3>
        <label class="date-label">
          Date
          <input
            type="date"
            class="tap"
            data-testid="training-date"
            [ngModel]="date()"
            (ngModelChange)="onDate($event)">
        </label>
      </header>

      <p class="rest" *ngIf="thursday()" data-testid="thursday-rest">
        Thursday is a rest day. Nothing is scheduled unless a coach already sent a template for this date.
      </p>
      <p class="banner" *ngIf="error()" data-testid="training-error">{{ error() }}</p>
      <p class="status" data-testid="training-status">{{ status() }}</p>

      <label class="picker-label" *ngIf="options().length">
        Template
        <select
          class="tap"
          data-testid="template-picker"
          [ngModel]="selectionKey()"
          (ngModelChange)="selectKey($event)">
          <option *ngFor="let option of options()" [ngValue]="option.key">{{ option.label }}</option>
        </select>
      </label>
      <button type="button" class="tap secondary" data-testid="new-template" (click)="startBlank()">New template</button>

      <ng-container *ngIf="definition() as def">
        <div class="mode-row">
          <button type="button" class="tap" [class.on]="mode() === 'log'" data-testid="mode-log" (click)="mode.set('log')">Log</button>
          <button type="button" class="tap" [class.on]="mode() === 'edit'" data-testid="mode-edit" (click)="mode.set('edit')">Edit template</button>
        </div>
        <p class="coach-note" *ngIf="mode() === 'edit' && source() !== 'user'">
          This keeps the coach template as it was sent. Save your own version, or a copy for this day.
        </p>

        <ng-container *ngIf="mode() === 'edit'">
          <label class="stack">Title
            <input class="tap text" data-testid="edit-title" [ngModel]="def.title" (ngModelChange)="patchDefinition({ title: $event })">
          </label>
          <label class="stack">Location
            <input class="tap text" data-testid="edit-location" [ngModel]="def.location" (ngModelChange)="patchDefinition({ location: $event })">
          </label>
          <div class="checks">
            <label><input type="checkbox" [ngModel]="def.includeRpe" (ngModelChange)="patchDefinition({ includeRpe: $event })"> Intensity (RPE)</label>
            <label><input type="checkbox" [ngModel]="def.includeDuration" (ngModelChange)="patchDefinition({ includeDuration: $event })"> Duration</label>
          </div>

          <h4>Pain sites</h4>
          <div class="edit-row" *ngFor="let site of def.painSites">
            <input class="tap text" [attr.data-testid]="'pain-label-' + site.id" [ngModel]="site.label" (ngModelChange)="renamePain(site.id, $event)">
            <button type="button" class="tap icon" [attr.data-testid]="'remove-pain-' + site.id" (click)="removePain(site.id)">Remove</button>
          </div>
          <button type="button" class="tap secondary" data-testid="add-pain-site" (click)="addPain()">Add pain site</button>

          <h4>Blocks</h4>
          <article
            class="block-edit"
            *ngFor="let block of def.blocks; let i = index"
            [attr.data-testid]="'edit-block-' + block.id"
            [attr.draggable]="desktopDrag"
            (dragstart)="onDragStart(i, $event)"
            (dragover)="onDragOver($event)"
            (drop)="onDrop(i, $event)">
            <div class="block-tools">
              <button type="button" class="drag-handle tap icon" [attr.data-testid]="'drag-' + block.id" title="Drag to reorder">Drag</button>
              <button type="button" class="tap icon" [attr.data-testid]="'block-up-' + block.id" (click)="shiftBlock(i, -1)" [disabled]="i === 0">Up</button>
              <button type="button" class="tap icon" [attr.data-testid]="'block-down-' + block.id" (click)="shiftBlock(i, 1)" [disabled]="i === def.blocks.length - 1">Down</button>
              <span class="block-kind">{{ block.kind }}</span>
              <button type="button" class="tap icon" [attr.data-testid]="'remove-' + block.id" (click)="deleteBlock(block.id)">Remove</button>
            </div>

            <ng-container *ngIf="block.kind === 'exercise'">
              <label class="stack">Name
                <input class="tap text" [attr.data-testid]="'name-' + block.id" [ngModel]="asExercise(block).name" (ngModelChange)="renameBlock(block.id, $event)">
              </label>
              <label class="stack">Prescription
                <select class="tap" [attr.data-testid]="'type-' + block.id" [ngModel]="asExercise(block).prescription.type" (ngModelChange)="changeType(block.id, $event)">
                  <option value="sets_reps">Sets × reps</option>
                  <option value="sets_seconds">Sets × seconds</option>
                  <option value="sets_max">Sets × max</option>
                </select>
              </label>
              <div class="inline">
                <label>Sets
                  <input class="tap-num" type="number" inputmode="numeric" min="1" max="20" step="1"
                    [attr.data-testid]="'sets-' + block.id"
                    [ngModel]="asExercise(block).prescription.sets"
                    (ngModelChange)="changeSets(block.id, $event)">
                </label>
                <label *ngIf="asExercise(block).prescription.type === 'sets_reps'">Reps
                  <input class="tap-num" type="number" inputmode="numeric" min="1" max="500" step="1"
                    [ngModel]="repsTarget(asExercise(block))" (ngModelChange)="changeRepsTarget(block.id, $event)">
                </label>
                <label *ngIf="asExercise(block).prescription.type === 'sets_seconds'">Seconds
                  <input class="tap-num" type="number" inputmode="numeric" min="1" max="600" step="1"
                    [ngModel]="secondsTarget(asExercise(block))" (ngModelChange)="changeSecondsTarget(block.id, $event)">
                </label>
                <label *ngIf="asExercise(block).prescription.type === 'sets_max'">Target min
                  <input class="tap-num" type="number" inputmode="numeric" min="0" max="600" step="1"
                    [ngModel]="maxMin(asExercise(block))" (ngModelChange)="changeMaxTarget(block.id, 'min', $event)">
                </label>
                <label *ngIf="asExercise(block).prescription.type === 'sets_max'">Target max
                  <input class="tap-num" type="number" inputmode="numeric" min="0" max="600" step="1"
                    [ngModel]="maxMax(asExercise(block))" (ngModelChange)="changeMaxTarget(block.id, 'max', $event)">
                </label>
              </div>
              <label class="stack">Rest
                <input class="tap text" [attr.data-testid]="'rest-' + block.id" [ngModel]="asExercise(block).rest" (ngModelChange)="patchExercise(block.id, { rest: $event })">
              </label>
              <label class="stack">Regression
                <input class="tap text" [attr.data-testid]="'regression-' + block.id" [ngModel]="asExercise(block).regression" (ngModelChange)="patchExercise(block.id, { regression: $event || null })">
              </label>
              <div class="inline">
                <label>Reps
                  <select class="tap" [ngModel]="fieldMode(asExercise(block), 'reps')" (ngModelChange)="setField(block.id, 'reps', $event)">
                    <option value="off">Off</option>
                    <option value="set">Each set</option>
                  </select>
                </label>
                <label>Hold s
                  <select class="tap" [ngModel]="fieldMode(asExercise(block), 'holdSeconds')" (ngModelChange)="setField(block.id, 'holdSeconds', $event)">
                    <option value="off">Off</option>
                    <option value="set">Each set</option>
                  </select>
                </label>
                <label>Assist lb
                  <select class="tap" [attr.data-testid]="'assist-mode-' + block.id" [ngModel]="fieldMode(asExercise(block), 'assistLb')" (ngModelChange)="setField(block.id, 'assistLb', $event)">
                    <option value="off">Off</option>
                    <option value="set">Each set</option>
                    <option value="once">Once</option>
                  </select>
                </label>
                <label>Load
                  <select class="tap" [ngModel]="fieldMode(asExercise(block), 'load')" (ngModelChange)="setField(block.id, 'load', $event)">
                    <option value="off">Off</option>
                    <option value="set">Each set</option>
                    <option value="once">Once</option>
                  </select>
                </label>
              </div>
            </ng-container>

            <ng-container *ngIf="block.kind === 'retest'">
              <label class="stack">Name
                <input class="tap text" [ngModel]="asRetest(block).name" (ngModelChange)="renameBlock(block.id, $event)">
              </label>
              <div class="edit-row" *ngFor="let line of asRetest(block).lines">
                <input class="tap text" [attr.data-testid]="'line-label-' + line.id" [ngModel]="line.label" (ngModelChange)="renameLine(block.id, line.id, $event)">
                <select class="tap" [ngModel]="line.input" (ngModelChange)="patchLine(block.id, line.id, { input: $event })">
                  <option value="count">Count</option>
                  <option value="seconds">Seconds</option>
                </select>
                <input class="tap text unit" placeholder="unit" [ngModel]="line.unit" (ngModelChange)="patchLine(block.id, line.id, { unit: $event || null })">
                <button type="button" class="tap icon" (click)="removeLine(block.id, line.id)">Remove</button>
              </div>
              <button type="button" class="tap secondary" [attr.data-testid]="'add-line-' + block.id" (click)="addLine(block.id)">Add line</button>
            </ng-container>

            <ng-container *ngIf="block.kind === 'circuit'">
              <label class="stack">Name
                <input class="tap text" [ngModel]="asCircuit(block).name" (ngModelChange)="renameBlock(block.id, $event)">
              </label>
              <label class="stack">Rest between
                <input class="tap text" [attr.data-testid]="'rest-between-' + block.id" [ngModel]="asCircuit(block).restBetween" (ngModelChange)="patchCircuit(block.id, { restBetween: $event || null })">
              </label>
              <div class="edit-row" *ngFor="let move of asCircuit(block).moves">
                <input class="tap text" [attr.data-testid]="'move-label-' + move.id" [ngModel]="move.label" (ngModelChange)="renameMove(block.id, move.id, $event)">
                <label><input type="checkbox" [ngModel]="move.count" (ngModelChange)="patchMove(block.id, move.id, { count: $event })"> Count</label>
                <label><input type="checkbox" [ngModel]="move.assistLb" (ngModelChange)="patchMove(block.id, move.id, { assistLb: $event })"> Assist</label>
                <input class="tap text unit" placeholder="per leg" [ngModel]="move.suffix" (ngModelChange)="patchMove(block.id, move.id, { suffix: $event || null })">
                <button type="button" class="tap icon" (click)="removeMove(block.id, move.id)">Remove</button>
              </div>
              <button type="button" class="tap secondary" [attr.data-testid]="'add-move-' + block.id" (click)="addMove(block.id)">Add move</button>
            </ng-container>

            <ng-container *ngIf="block.kind === 'finisher'">
              <label class="stack">Name
                <input class="tap text" [attr.data-testid]="'finisher-name-' + block.id" [ngModel]="asFinisher(block).name" (ngModelChange)="renameBlock(block.id, $event)">
              </label>
              <label class="stack">Minutes
                <input class="tap-num" type="number" inputmode="numeric" min="1" max="180" step="1"
                  [ngModel]="asFinisher(block).durationMinutes" (ngModelChange)="patchFinisher(block.id, $event)">
              </label>
            </ng-container>
          </article>

          <div class="add-row">
            <button type="button" class="tap" data-testid="add-exercise" (click)="insertBlock('exercise')">Add exercise</button>
            <button type="button" class="tap" data-testid="add-retest" (click)="insertBlock('retest')">Add retest</button>
            <button type="button" class="tap" data-testid="add-circuit" (click)="insertBlock('circuit')">Add circuit</button>
            <button type="button" class="tap" data-testid="add-finisher" (click)="insertBlock('finisher')">Add finisher</button>
          </div>
          <div class="save-row" *ngIf="source() !== 'user'">
            <button type="button" class="tap primary" data-testid="save-day-copy" (click)="saveCopy('day')">Save today's copy</button>
            <button type="button" class="tap" data-testid="save-my-version" (click)="saveCopy('library')">Save my version</button>
          </div>
          <div class="save-row" *ngIf="source() === 'user'">
            <button type="button" class="tap primary" data-testid="save-changes" (click)="saveOwn()">Save changes</button>
          </div>
        </ng-container>

        <ng-container *ngIf="mode() === 'log' && responses() as res">
          <h4 class="session-title" data-testid="session-title">{{ def.title }}<span *ngIf="def.location"> · {{ def.location }}</span></h4>
          <div class="pain" *ngIf="def.painSites.length">
            <span class="pain-label">Pain before</span>
            <label *ngFor="let site of def.painSites">{{ site.label }}
              <input class="tap-num" type="number" inputmode="numeric" min="0" max="10" step="1"
                [attr.data-testid]="'pain-before-' + site.id"
                [value]="res.painBefore[site.id] ?? ''"
                (change)="setPain('before', site.id, inputValue($event))">
            </label>
          </div>

          <article class="log-block" *ngFor="let block of def.blocks" [attr.data-testid]="'log-block-' + block.id">
            <ng-container *ngIf="block.kind === 'exercise'">
              <h5>{{ asExercise(block).name }}</h5>
              <p class="rx" [attr.data-testid]="'rx-' + block.id">
                {{ rx(asExercise(block)) }}
                <span *ngIf="asExercise(block).regression && asExercise(block).prescription.type !== 'sets_max'"> · regress: {{ asExercise(block).regression }}</span>
              </p>
              <div class="set-row" *ngFor="let set of exerciseSets(block.id); let i = index">
                <span>Set {{ i + 1 }}</span>
                <label *ngIf="asExercise(block).perSet.includes('reps')">Reps
                  <input class="tap-num" type="number" inputmode="numeric" min="0" max="500" step="1"
                    [attr.data-testid]="'reps-' + block.id + '-' + i"
                    [value]="set.reps ?? ''" (change)="setSetField(block.id, i, 'reps', inputValue($event))">
                </label>
                <label *ngIf="asExercise(block).perSet.includes('holdSeconds')">Hold s
                  <input class="tap-num" type="number" inputmode="numeric" min="0" max="3600" step="1"
                    [attr.data-testid]="'hold-' + block.id + '-' + i"
                    [value]="set.holdSeconds ?? ''" (change)="setSetField(block.id, i, 'holdSeconds', inputValue($event))">
                </label>
                <label *ngIf="asExercise(block).perSet.includes('assistLb')">Assist lb
                  <input class="tap-num" type="number" inputmode="decimal" min="0" max="2000" step="0.5"
                    [value]="set.assistLb ?? ''" (change)="setSetField(block.id, i, 'assistLb', inputValue($event))">
                </label>
                <label *ngIf="asExercise(block).perSet.includes('load')">Load
                  <input class="tap-num" type="number" inputmode="decimal" min="0" max="2000" step="0.5"
                    [value]="set.load ?? ''" (change)="setSetField(block.id, i, 'load', inputValue($event))">
                </label>
              </div>
              <label *ngIf="asExercise(block).perExercise.includes('assistLb')">Assist lb
                <input class="tap-num" type="number" inputmode="decimal" min="0" max="2000" step="0.5"
                  [attr.data-testid]="'assist-' + block.id"
                  [value]="exerciseAssist(block.id) ?? ''" (change)="setExerciseNumber(block.id, 'assistLb', inputValue($event))">
              </label>
              <label *ngIf="asExercise(block).perExercise.includes('load')">Load
                <input class="tap-num" type="number" inputmode="decimal" min="0" max="2000" step="0.5"
                  [value]="exerciseLoad(block.id) ?? ''" (change)="setExerciseNumber(block.id, 'load', inputValue($event))">
              </label>
            </ng-container>

            <ng-container *ngIf="block.kind === 'retest'">
              <h5>{{ asRetest(block).name }}</h5>
              <label *ngFor="let line of asRetest(block).lines">{{ line.label }}
                <input class="tap-num" type="number" inputmode="numeric" min="0" max="3600" step="1"
                  [attr.data-testid]="'retest-' + line.id"
                  [value]="lineValue(block.id, line.id) ?? ''" (change)="setLineValue(block.id, line.id, inputValue($event))">
                <span *ngIf="line.unit">{{ line.unit }}</span>
              </label>
            </ng-container>

            <ng-container *ngIf="block.kind === 'circuit'">
              <h5>{{ asCircuit(block).name }}</h5>
              <p class="rx" *ngIf="asCircuit(block).restBetween">rest {{ asCircuit(block).restBetween }}</p>
              <div class="set-row" *ngFor="let move of asCircuit(block).moves">
                <span>{{ move.label }} <span *ngIf="move.suffix">{{ move.suffix }}</span></span>
                <label *ngIf="move.count">Count
                  <input class="tap-num" type="number" inputmode="numeric" min="0" max="500" step="1"
                    [attr.data-testid]="'move-count-' + move.id"
                    [value]="moveCount(block.id, move.id) ?? ''" (change)="setMoveValue(block.id, move.id, 'count', inputValue($event))">
                </label>
                <label *ngIf="move.assistLb">Assist lb
                  <input class="tap-num" type="number" inputmode="decimal" min="0" max="2000" step="0.5"
                    [attr.data-testid]="'move-assist-' + move.id"
                    [value]="moveAssist(block.id, move.id) ?? ''" (change)="setMoveValue(block.id, move.id, 'assistLb', inputValue($event))">
                </label>
              </div>
            </ng-container>

            <ng-container *ngIf="block.kind === 'finisher'">
              <h5>{{ asFinisher(block).name }}<span *ngIf="asFinisher(block).durationMinutes"> · {{ asFinisher(block).durationMinutes }} min</span></h5>
              <label class="done">
                <input type="checkbox" class="tap-check" [attr.data-testid]="'done-' + block.id"
                  [ngModel]="finisherDone(block.id)" (ngModelChange)="setDone(block.id, $event)">
                Done
              </label>
            </ng-container>
          </article>

          <div class="pain" *ngIf="def.painSites.length">
            <span class="pain-label">Pain after</span>
            <label *ngFor="let site of def.painSites">{{ site.label }}
              <input class="tap-num" type="number" inputmode="numeric" min="0" max="10" step="1"
                [attr.data-testid]="'pain-after-' + site.id"
                [value]="res.painAfter[site.id] ?? ''"
                (change)="setPain('after', site.id, inputValue($event))">
            </label>
          </div>
          <label *ngIf="def.includeRpe" class="stack">Intensity (RPE 1–10)
            <input class="tap-num" type="number" inputmode="numeric" min="1" max="10" step="1"
              data-testid="rpe" [value]="res.rpe ?? ''" (change)="setSessionNumber('rpe', inputValue($event))">
          </label>
          <label *ngIf="def.includeDuration" class="stack">Duration (minutes)
            <input class="tap-num" type="number" inputmode="numeric" min="1" max="600" step="1"
              data-testid="duration" [value]="res.durationMinutes ?? ''" (change)="setSessionNumber('duration', inputValue($event))">
          </label>
          <label class="stack">Notes
            <textarea class="tap text" data-testid="notes" rows="3" [ngModel]="res.notes" (ngModelChange)="setNotes($event)"></textarea>
          </label>
        </ng-container>

        <div class="actions" *ngIf="mode() === 'log'">
          <button type="button" class="tap" data-testid="save-draft" (click)="saveDraftNow()">Save draft</button>
          <button type="button" class="tap primary" data-testid="submit-session" (click)="submit()">Submit</button>
          <button type="button" class="tap" data-testid="show-text" (click)="showText()">Show text</button>
        </div>
        <pre class="export" *ngIf="exportText()" data-testid="export-text">{{ exportText() }}</pre>
        <button type="button" class="tap" *ngIf="exportText()" data-testid="copy-text" (click)="copyText()">Copy for coach</button>
      </ng-container>
    </section>
  `,
  styles: [`
    .train { color: var(--eso-text, #e2cfa8); display: flex; flex-direction: column; gap: 12px; padding-bottom: 24px; }
    .train-head, .mode-row, .save-row, .actions, .add-row, .inline, .checks, .block-tools, .set-row, .edit-row, .pain {
      display: flex; flex-wrap: wrap; gap: 8px; align-items: center;
    }
    .train-head { justify-content: space-between; }
    h3, h4, h5 { font-family: var(--font-title, Georgia, serif); color: var(--eso-gold-bright, #f2c96a); margin: 8px 0; }
    h5 { font-size: 16px; }
    .rest, .coach-note { background: rgba(201, 168, 76, 0.12); border: 1px solid var(--eso-border, #9a7830); padding: 10px 12px; border-radius: 8px; }
    .banner { color: #ffb4a8; }
    .status { min-height: 1.2em; color: var(--eso-text-dim, #a08858); }
    .tap, .tap-num, .text, select.tap, textarea.tap {
      min-height: 48px; font-size: 18px; border-radius: 8px;
      background: var(--eso-bg-input, #090705); color: var(--eso-text-bright, #fff8e8);
      border: 1px solid var(--eso-border, #9a7830); padding: 8px 12px;
    }
    .tap-num { width: 96px; text-align: center; }
    .text { width: 100%; }
    .stack { display: flex; flex-direction: column; gap: 4px; width: 100%; }
    .picker-label, .date-label { display: flex; flex-direction: column; gap: 4px; font-size: 14px; }
    select.tap { width: 100%; }
    button.tap { cursor: pointer; }
    button.primary, button.on { background: rgba(201, 168, 76, 0.25); border-color: var(--eso-gold, #c9a84c); }
    button.icon { min-width: 64px; }
    button:disabled { opacity: 0.4; }
    .log-block, .block-edit {
      border: 1px solid var(--eso-border-subtle, rgba(110, 82, 28, 0.35));
      border-radius: 10px; padding: 12px; background: rgba(0, 0, 0, 0.2);
    }
    .rx { margin: 0 0 8px; color: var(--eso-gold, #c9a84c); font-size: 16px; }
    .set-row, .pain label, .done { gap: 8px; }
    .tap-check { width: 28px; height: 28px; }
    .unit { max-width: 120px; }
    .export {
      white-space: pre-wrap; background: #090705; padding: 12px; border-radius: 8px;
      font-size: 14px; line-height: 1.4;
    }
    .drag-handle { display: none; }
    @media (hover: hover) and (pointer: fine) and (min-width: 800px) {
      .drag-handle { display: inline-flex; }
    }
  `],
})
export class TrainingLogPanelComponent implements OnInit, OnDestroy {
  @Input() initialDate: string | null = null;

  readonly date = signal(localToday());
  readonly mode = signal<'log' | 'edit'>('log');
  readonly error = signal<string | null>(null);
  readonly status = signal('');
  readonly templates = signal<ApiTemplate[]>([]);
  readonly samples = signal<ApiSample[]>([]);
  readonly logs = signal<ApiLog[]>([]);
  readonly selectionKey = signal<string | null>(null);
  readonly definition = signal<TrainingDefinition | null>(null);
  readonly responses = signal<TrainingResponses | null>(null);
  readonly source = signal<WorkingSource>('sample');
  readonly templateId = signal<string | null>(null);
  readonly exportText = signal('');

  desktopDrag = false;
  private optionCache: Array<{ key: string; label: string }> = [];
  private optionStamp = '';
  private parentKey = SAMPLE_TEMPLATE_KEY;
  private createKey: string | null = null;
  private submitted = false;
  private dragFrom = -1;
  private draftTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly http = inject(HttpClient);

  ngOnInit(): void {
    if (this.initialDate) this.date.set(this.initialDate);
    this.desktopDrag = typeof window.matchMedia === 'function'
      && window.matchMedia('(hover: hover) and (pointer: fine) and (min-width: 800px)').matches;
    this.load();
  }

  ngOnDestroy(): void {
    if (this.draftTimer) clearTimeout(this.draftTimer);
  }

  inputValue(event: Event): string {
    const target = event.target;
    return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ? target.value : '';
  }

  thursday(): boolean {
    return isThursday(this.date());
  }

  options(): Array<{ key: string; label: string }> {
    const stamp = [
      ...this.samples().map(sample => sample.key + sample.definition.title),
      ...this.templates().map(template => template.id + template.source + template.definition.title + (template.sessionDate ?? '')),
    ].join('|');
    if (stamp === this.optionStamp) return this.optionCache;
    const sampleOptions = this.samples().map(sample => ({
      key: sample.key,
      label: `${sample.definition.title} (sample)`,
    }));
    const stored = this.templates().map(template => ({
      key: `tpl:${template.id}`,
      label: `${template.definition.title} (${template.source === 'agent' ? 'coach' : template.sessionDate ? 'my copy' : 'saved'})`,
    }));
    this.optionCache = [...sampleOptions, ...stored];
    this.optionStamp = stamp;
    return this.optionCache;
  }

  onDate(value: string): void {
    if (value === this.date()) return;
    this.date.set(value);
    this.exportText.set('');
    this.load();
  }

  selectKey(key: string): void {
    if (!key || (key === this.selectionKey() && this.definition())) return;
    this.selectionKey.set(key);
    if (key === SAMPLE_TEMPLATE_KEY) {
      const definition = sampleDefinition();
      this.open(definition, 'sample', null, SAMPLE_TEMPLATE_KEY, this.responsesFor(definition, SAMPLE_TEMPLATE_KEY));
      return;
    }
    const template = this.templates().find(item => `tpl:${item.id}` === key);
    if (!template) return;
    const definition = parseDefinition(template.definition);
    this.open(
      definition,
      template.source,
      template.id,
      template.lineageKey || template.idempotencyKey,
      this.responsesFor(definition, template.idempotencyKey),
    );
  }

  startBlank(): void {
    const definition = parseDefinition({
      title: 'Training',
      location: '',
      sessionDate: this.thursday() ? null : this.date(),
      painSites: [
        { id: 'wrist', label: 'wrist' },
        { id: 'elbow', label: 'elbow' },
        { id: 'foot', label: 'foot' },
      ],
      includeRpe: true,
      includeDuration: true,
      blocks: [blankExercise('main-lift')],
    });
    this.createKey = `user-template:${newLocalId('tpl')}`;
    this.mode.set('edit');
    this.open(definition, 'user', null, this.createKey, emptyResponses(definition));
    this.persistLocal();
  }

  rx(block: ExerciseBlock): string {
    const text = formatPrescription(block);
    return block.rest ? `${text} · rest ${block.rest}` : text;
  }

  asExercise(block: TrainingBlock): ExerciseBlock {
    if (block.kind !== 'exercise') throw new Error('exercise');
    return block;
  }

  asRetest(block: TrainingBlock): RetestBlock {
    if (block.kind !== 'retest') throw new Error('retest');
    return block;
  }

  asCircuit(block: TrainingBlock): CircuitBlock {
    if (block.kind !== 'circuit') throw new Error('circuit');
    return block;
  }

  asFinisher(block: TrainingBlock): FinisherBlock {
    if (block.kind !== 'finisher') throw new Error('finisher');
    return block;
  }

  repsTarget(block: ExerciseBlock): number | null {
    return block.prescription.type === 'sets_reps' ? block.prescription.reps : null;
  }

  secondsTarget(block: ExerciseBlock): number | null {
    return block.prescription.type === 'sets_seconds' ? block.prescription.seconds : null;
  }

  maxMin(block: ExerciseBlock): number | null {
    return block.prescription.type === 'sets_max' ? block.prescription.targetMinSeconds : null;
  }

  maxMax(block: ExerciseBlock): number | null {
    return block.prescription.type === 'sets_max' ? block.prescription.targetMaxSeconds : null;
  }

  fieldMode(block: ExerciseBlock, field: PerSetField): 'off' | 'set' | 'once' {
    if (block.perSet.includes(field)) return 'set';
    if (field === 'assistLb' || field === 'load') {
      if (block.perExercise.includes(field)) return 'once';
    }
    return 'off';
  }

  exerciseSets(blockId: string) {
    const block = this.responses()?.blocks[blockId];
    return block && block.kind === 'exercise' ? block.sets : [];
  }

  exerciseAssist(blockId: string): number | null {
    const block = this.responses()?.blocks[blockId];
    return block && block.kind === 'exercise' ? block.assistLb : null;
  }

  exerciseLoad(blockId: string): number | null {
    const block = this.responses()?.blocks[blockId];
    return block && block.kind === 'exercise' ? block.load : null;
  }

  lineValue(blockId: string, lineId: string): number | null {
    const block = this.responses()?.blocks[blockId];
    if (!block || block.kind !== 'retest') return null;
    return block.lines[lineId] ?? null;
  }

  moveCount(blockId: string, moveId: string): number | null {
    const block = this.responses()?.blocks[blockId];
    if (!block || block.kind !== 'circuit') return null;
    return block.moves[moveId]?.count ?? null;
  }

  moveAssist(blockId: string, moveId: string): number | null {
    const block = this.responses()?.blocks[blockId];
    if (!block || block.kind !== 'circuit') return null;
    return block.moves[moveId]?.assistLb ?? null;
  }

  finisherDone(blockId: string): boolean {
    const block = this.responses()?.blocks[blockId];
    return !!block && block.kind === 'finisher' && block.done === true;
  }

  patchDefinition(patch: Partial<TrainingDefinition>): void {
    const definition = this.definition();
    if (!definition) return;
    this.commit({ ...definition, ...patch });
  }

  renameBlock(id: string, name: string): void {
    const definition = this.definition();
    if (!definition) return;
    const blocks = definition.blocks.map(block => block.id === id ? { ...block, name } : block);
    this.commit({ ...definition, blocks });
  }

  patchExercise(id: string, patch: Partial<ExerciseBlock>): void {
    const definition = this.definition();
    if (!definition) return;
    this.commit(updateExercise(definition, id, patch));
  }

  changeType(id: string, type: 'sets_reps' | 'sets_seconds' | 'sets_max'): void {
    const block = this.exerciseBlock(id);
    const definition = this.definition();
    if (!block || !definition) return;
    const next = setPrescriptionType(block, type);
    this.commit(updateExercise(definition, id, { prescription: next.prescription }));
  }

  changeSets(id: string, value: unknown): void {
    const block = this.exerciseBlock(id);
    if (!block) return;
    const sets = this.wholeOrKeep(block.prescription.sets, value, 1, 20);
    if (sets == null) return;
    const prescription = { ...block.prescription, sets };
    this.patchExercise(id, { prescription });
  }

  changeRepsTarget(id: string, value: unknown): void {
    const block = this.exerciseBlock(id);
    if (!block || block.prescription.type !== 'sets_reps') return;
    const reps = this.wholeOrKeep(block.prescription.reps, value, 1, 500);
    if (reps == null) return;
    this.patchExercise(id, { prescription: { ...block.prescription, reps } });
  }

  changeSecondsTarget(id: string, value: unknown): void {
    const block = this.exerciseBlock(id);
    if (!block || block.prescription.type !== 'sets_seconds') return;
    const seconds = this.wholeOrKeep(block.prescription.seconds, value, 1, 600);
    if (seconds == null) return;
    this.patchExercise(id, { prescription: { ...block.prescription, seconds } });
  }

  changeMaxTarget(id: string, which: 'min' | 'max', value: unknown): void {
    const block = this.exerciseBlock(id);
    if (!block || block.prescription.type !== 'sets_max') return;
    const current = which === 'min' ? block.prescription.targetMinSeconds : block.prescription.targetMaxSeconds;
    const next = value == null || value === '' ? null : this.wholeOrKeep(current, value, 0, 600);
    if (value !== '' && value != null && next == null) return;
    this.patchExercise(id, {
      prescription: {
        ...block.prescription,
        targetMinSeconds: which === 'min' ? next : block.prescription.targetMinSeconds,
        targetMaxSeconds: which === 'max' ? next : block.prescription.targetMaxSeconds,
      },
    });
  }

  setField(id: string, field: PerSetField, mode: 'off' | 'set' | 'once'): void {
    const block = this.exerciseBlock(id);
    const definition = this.definition();
    if (!block || !definition) return;
    try {
      const next = setExerciseField(block, field, mode);
      this.commit(updateExercise(definition, id, { perSet: next.perSet, perExercise: next.perExercise }));
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'That field change is not valid');
    }
  }

  shiftBlock(index: number, direction: -1 | 1): void {
    const definition = this.definition();
    if (!definition) return;
    this.commit(moveBlock(definition, index, direction));
  }

  deleteBlock(id: string): void {
    const definition = this.definition();
    if (!definition) return;
    this.commit(removeBlock(definition, id));
  }

  insertBlock(kind: 'exercise' | 'retest' | 'circuit' | 'finisher'): void {
    const definition = this.definition();
    if (!definition) return;
    const block = kind === 'exercise' ? blankExercise()
      : kind === 'retest' ? blankRetest()
        : kind === 'circuit' ? blankCircuit()
          : blankFinisher();
    this.commit(addBlock(definition, block));
  }

  addPain(): void {
    const definition = this.definition();
    if (!definition) return;
    this.commit(setPainSites(definition, [...definition.painSites, { id: newLocalId('site'), label: 'site' }]));
  }

  removePain(id: string): void {
    const definition = this.definition();
    if (!definition) return;
    this.commit(setPainSites(definition, definition.painSites.filter(site => site.id !== id)));
  }

  renamePain(id: string, label: string): void {
    const definition = this.definition();
    if (!definition) return;
    const painSites = definition.painSites.map(site => site.id === id ? { ...site, label } : site);
    this.commit({ ...definition, painSites });
  }

  renameLine(blockId: string, lineId: string, label: string): void {
    this.patchLine(blockId, lineId, { label });
  }

  patchLine(blockId: string, lineId: string, patch: Partial<RetestBlock['lines'][number]>): void {
    const definition = this.definition();
    if (!definition) return;
    const blocks = definition.blocks.map(block => {
      if (block.id !== blockId || block.kind !== 'retest') return block;
      return { ...block, lines: block.lines.map(line => line.id === lineId ? { ...line, ...patch } : line) };
    });
    this.commit({ ...definition, blocks });
  }

  addLine(blockId: string): void {
    const definition = this.definition();
    if (!definition) return;
    const blocks = definition.blocks.map(block => {
      if (block.id !== blockId || block.kind !== 'retest') return block;
      return { ...block, lines: [...block.lines, { id: newLocalId('line'), label: 'Test', input: 'count' as const, unit: null }] };
    });
    this.commit({ ...definition, blocks });
  }

  removeLine(blockId: string, lineId: string): void {
    const definition = this.definition();
    if (!definition) return;
    const blocks = definition.blocks.map(block => {
      if (block.id !== blockId || block.kind !== 'retest') return block;
      return { ...block, lines: block.lines.filter(line => line.id !== lineId) };
    });
    this.commit({ ...definition, blocks });
  }

  renameMove(blockId: string, moveId: string, label: string): void {
    this.patchMove(blockId, moveId, { label });
  }

  patchCircuit(blockId: string, patch: Partial<CircuitBlock>): void {
    const definition = this.definition();
    if (!definition) return;
    const blocks = definition.blocks.map(block => block.id === blockId && block.kind === 'circuit' ? { ...block, ...patch } : block);
    this.commit({ ...definition, blocks });
  }

  patchMove(blockId: string, moveId: string, patch: Partial<CircuitBlock['moves'][number]>): void {
    const definition = this.definition();
    if (!definition) return;
    const blocks = definition.blocks.map(block => {
      if (block.id !== blockId || block.kind !== 'circuit') return block;
      return { ...block, moves: block.moves.map(move => move.id === moveId ? { ...move, ...patch } : move) };
    });
    this.commit({ ...definition, blocks });
  }

  addMove(blockId: string): void {
    const definition = this.definition();
    if (!definition) return;
    const blocks = definition.blocks.map(block => {
      if (block.id !== blockId || block.kind !== 'circuit') return block;
      return {
        ...block,
        moves: [...block.moves, { id: newLocalId('move'), label: 'Move', count: true, assistLb: false, suffix: null }],
      };
    });
    this.commit({ ...definition, blocks });
  }

  removeMove(blockId: string, moveId: string): void {
    const definition = this.definition();
    if (!definition) return;
    const blocks = definition.blocks.map(block => {
      if (block.id !== blockId || block.kind !== 'circuit') return block;
      return { ...block, moves: block.moves.filter(move => move.id !== moveId) };
    });
    this.commit({ ...definition, blocks });
  }

  patchFinisher(blockId: string, value: unknown): void {
    const definition = this.definition();
    if (!definition) return;
    const blocks = definition.blocks.map(block => {
      if (block.id !== blockId || block.kind !== 'finisher') return block;
      const durationMinutes = value == null || value === '' ? null : this.wholeOrKeep(block.durationMinutes, value, 1, 180);
      return { ...block, durationMinutes };
    });
    this.commit({ ...definition, blocks });
  }

  onDragStart(index: number, event: DragEvent): void {
    this.dragFrom = index;
    event.dataTransfer?.setData('text/plain', String(index));
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
  }

  onDrop(index: number, event: DragEvent): void {
    event.preventDefault();
    const from = this.dragFrom;
    this.dragFrom = -1;
    const definition = this.definition();
    if (!this.desktopDrag || !definition || from < 0 || from === index) return;
    this.commit(reorderBlocks(definition, from, index));
  }

  setSetField(blockId: string, index: number, field: 'reps' | 'holdSeconds' | 'assistLb' | 'load', value: unknown): void {
    const responses = this.responses();
    if (!responses) return;
    const block = responses.blocks[blockId];
    if (!block || block.kind !== 'exercise' || !block.sets[index]) return;
    const current = block.sets[index][field];
    const next = field === 'assistLb' || field === 'load'
      ? this.decimalOrKeep(current, value, 0, 2000)
      : this.wholeOrKeep(current, value, 0, field === 'holdSeconds' ? 3600 : 500);
    if (next === current) return;
    const sets = block.sets.slice();
    sets[index] = { ...block.sets[index], [field]: next };
    this.writeBlock(blockId, { ...block, sets });
  }

  setExerciseNumber(blockId: string, field: 'assistLb' | 'load', value: unknown): void {
    const responses = this.responses();
    if (!responses) return;
    const block = responses.blocks[blockId];
    if (!block || block.kind !== 'exercise') return;
    const next = this.decimalOrKeep(block[field], value, 0, 2000);
    if (next === block[field]) return;
    this.writeBlock(blockId, { ...block, [field]: next });
  }

  setPain(which: 'before' | 'after', siteId: string, value: unknown): void {
    const responses = this.responses();
    if (!responses) return;
    const bag = which === 'before' ? responses.painBefore : responses.painAfter;
    const next = this.wholeOrKeep(bag[siteId] ?? null, value, 0, 10);
    if (next === (bag[siteId] ?? null)) return;
    const updated = { ...bag, [siteId]: next };
    this.responses.set(which === 'before'
      ? { ...responses, painBefore: updated }
      : { ...responses, painAfter: updated });
    this.afterResponseEdit();
  }

  setLineValue(blockId: string, lineId: string, value: unknown): void {
    const responses = this.responses();
    if (!responses) return;
    const block = responses.blocks[blockId];
    if (!block || block.kind !== 'retest') return;
    const next = this.wholeOrKeep(block.lines[lineId] ?? null, value, 0, 3600);
    if (next === (block.lines[lineId] ?? null)) return;
    this.writeBlock(blockId, { ...block, lines: { ...block.lines, [lineId]: next } });
  }

  setMoveValue(blockId: string, moveId: string, field: 'count' | 'assistLb', value: unknown): void {
    const responses = this.responses();
    if (!responses) return;
    const block = responses.blocks[blockId];
    if (!block || block.kind !== 'circuit') return;
    const current = block.moves[moveId] ?? { count: null, assistLb: null };
    const next = field === 'count'
      ? this.wholeOrKeep(current.count, value, 0, 500)
      : this.decimalOrKeep(current.assistLb, value, 0, 2000);
    if (next === current[field]) return;
    this.writeBlock(blockId, {
      ...block,
      moves: { ...block.moves, [moveId]: { ...current, [field]: next } },
    });
  }

  setDone(blockId: string, done: boolean): void {
    const responses = this.responses();
    if (!responses) return;
    const block = responses.blocks[blockId];
    if (!block || block.kind !== 'finisher' || block.done === done) return;
    this.writeBlock(blockId, { ...block, done });
  }

  setSessionNumber(field: 'rpe' | 'duration', value: unknown): void {
    const responses = this.responses();
    if (!responses) return;
    if (field === 'rpe') {
      const rpe = this.wholeOrKeep(responses.rpe, value, 1, 10);
      if (rpe === responses.rpe) return;
      this.responses.set({ ...responses, rpe });
    } else {
      const durationMinutes = this.wholeOrKeep(responses.durationMinutes, value, 1, 600);
      if (durationMinutes === responses.durationMinutes) return;
      this.responses.set({ ...responses, durationMinutes });
    }
    this.afterResponseEdit();
  }

  setNotes(notes: string): void {
    const responses = this.responses();
    if (!responses || notes === responses.notes) return;
    this.responses.set({ ...responses, notes: notes.slice(0, 4000) });
    this.afterResponseEdit();
  }

  saveDraftNow(): void {
    this.persistLocal();
    this.postLog('draft');
  }

  submit(): void {
    this.persistLocal();
    this.postLog('submitted');
  }

  showText(): void {
    const definition = this.definition();
    const responses = this.responses();
    if (!definition || !responses) return;
    try {
      const parsed = parseResponses(definition, responses);
      this.exportText.set(renderSession(definition, parsed, this.date()));
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Could not render the session');
    }
  }

  copyText(): void {
    const text = this.exportText();
    if (!text || !navigator.clipboard) return;
    void navigator.clipboard.writeText(text).then(() => this.status.set('Copied'));
  }

  saveCopy(mode: 'day' | 'library'): void {
    const definition = this.definition();
    if (!definition) return;
    const sessionDate = mode === 'day' ? this.date() : null;
    this.http.post<{ template: ApiTemplate }>(`${environment.apiUrl}/api/system/training-templates/fork`, {
      parentKey: this.parentKey,
      forkedFromId: this.source() === 'sample' ? null : this.templateId(),
      mode,
      sessionDate,
      definition: { ...definition, sessionDate },
    }).subscribe({
      next: result => {
        this.rememberTemplate(result.template);
        this.status.set(mode === 'day' ? 'Saved a copy for this day' : 'Saved your version');
        this.error.set(null);
        this.persistLocal();
      },
      error: err => this.error.set(this.messageOf(err)),
    });
  }

  saveOwn(): void {
    const definition = this.definition();
    if (!definition) return;
    const id = this.templateId();
    if (!id) {
      this.http.post<{ template: ApiTemplate }>(`${environment.apiUrl}/api/system/training-templates`, {
        idempotencyKey: this.createKey ?? `user-template:${this.date()}`,
        definition: { ...definition, sessionDate: definition.sessionDate },
      }).subscribe({
        next: result => {
          this.rememberTemplate(result.template);
          this.status.set('Template saved');
          this.persistLocal();
        },
        error: err => this.error.set(this.messageOf(err)),
      });
      return;
    }
    this.http.patch<{ template: ApiTemplate }>(`${environment.apiUrl}/api/system/training-templates/${id}`, {
      definition,
    }).subscribe({
      next: result => {
        this.rememberTemplate(result.template);
        this.status.set('Changes saved');
        this.persistLocal();
      },
      error: err => this.error.set(this.messageOf(err)),
    });
  }

  private load(): void {
    const date = this.date();
    this.http.get<ListResponse>(`${environment.apiUrl}/api/system/training-templates?date=${date}`).subscribe({
      next: body => {
        this.samples.set(body.samples?.length ? body.samples : [{
          key: SAMPLE_TEMPLATE_KEY,
          source: 'sample',
          definition: sampleDefinition(),
        }]);
        this.templates.set(body.templates ?? []);
        this.logs.set(body.logs ?? []);
        this.restore(date);
      },
      error: () => {
        this.samples.set([{ key: SAMPLE_TEMPLATE_KEY, source: 'sample', definition: sampleDefinition() }]);
        this.templates.set([]);
        this.logs.set([]);
        this.error.set('Could not reach the server. This form is saved on this phone.');
        this.restore(date);
      },
    });
  }

  private restore(date: string): void {
    const local = this.readLocal(date);
    const newest = this.logs()[0];
    if (local && (!newest || local.savedAt >= newest.updatedAt)) {
      this.restoreLocal(local);
      return;
    }
    if (newest) {
      this.restoreLog(newest);
      return;
    }
    this.openSuggested();
  }

  private openSuggested(): void {
    const choices = [
      ...this.samples().map(sample => ({
        key: sample.key,
        source: 'sample' as const,
        sessionDate: sample.definition.sessionDate,
      })),
      ...this.templates().map(template => ({
        key: template.idempotencyKey,
        source: template.source,
        sessionDate: template.sessionDate,
      })),
    ];
    const pick = suggestTemplate(this.date(), choices);
    if (!pick) {
      this.definition.set(null);
      this.responses.set(null);
      this.selectionKey.set(null);
      this.status.set('Nothing scheduled');
      return;
    }
    if (pick.source === 'sample') {
      this.selectKey(SAMPLE_TEMPLATE_KEY);
      return;
    }
    const template = this.templates().find(item => item.idempotencyKey === pick.key);
    if (template) this.selectKey(`tpl:${template.id}`);
  }

  private restoreLocal(local: LocalDraft): void {
    try {
      const definition = parseDefinition(local.definition);
      const responses = parseResponses(definition, local.responses);
      this.createKey = local.createKey;
      this.mode.set(local.mode);
      this.open(definition, local.source, local.templateId, local.parentKey, responses);
      this.submitted = false;
      this.status.set('Draft restored on this phone');
    } catch {
      this.openSuggested();
    }
  }

  private restoreLog(log: ApiLog): void {
    try {
      const definition = parseDefinition(log.definition);
      const responses = parseResponses(definition, log.responses);
      const template = log.templateId ? this.templates().find(item => item.id === log.templateId) : undefined;
      const source: WorkingSource = template?.source
        ?? (log.templateKey === SAMPLE_TEMPLATE_KEY ? 'sample' : 'user');
      this.open(definition, source, log.templateId, template?.lineageKey ?? log.templateKey, responses);
      this.submitted = log.status === 'submitted';
      this.exportText.set(log.plainText);
      this.status.set(log.status === 'submitted' ? 'Submitted session' : 'Draft from the server');
    } catch {
      this.openSuggested();
    }
  }

  private open(
    definition: TrainingDefinition,
    source: WorkingSource,
    templateId: string | null,
    parentKey: string,
    responses: TrainingResponses,
  ): void {
    this.definition.set(definition);
    this.responses.set(responses);
    this.source.set(source);
    this.templateId.set(templateId);
    this.parentKey = parentKey;
    this.selectionKey.set(templateId ? `tpl:${templateId}` : source === 'sample' ? SAMPLE_TEMPLATE_KEY : this.selectionKey());
    this.submitted = false;
  }

  private responsesFor(definition: TrainingDefinition, templateKey: string): TrainingResponses {
    const log = this.logs().find(item => item.templateKey === templateKey && item.sessionDate === this.date());
    if (!log) return emptyResponses(definition);
    try {
      return parseResponses(definition, log.responses);
    } catch {
      return emptyResponses(definition);
    }
  }

  private commit(next: TrainingDefinition): void {
    const previous = this.responses();
    try {
      const definition = parseDefinition(next);
      this.definition.set(definition);
      this.responses.set(reconcileResponses(definition, previous));
      this.error.set(null);
      this.persistLocal();
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Could not update the template');
    }
  }

  private exerciseBlock(id: string): ExerciseBlock | null {
    const block = this.definition()?.blocks.find(item => item.id === id);
    return block && block.kind === 'exercise' ? block : null;
  }

  private writeBlock(blockId: string, block: TrainingResponses['blocks'][string]): void {
    const responses = this.responses();
    if (!responses) return;
    this.responses.set({ ...responses, blocks: { ...responses.blocks, [blockId]: block } });
    this.afterResponseEdit();
  }

  private afterResponseEdit(): void {
    this.persistLocal();
    this.scheduleServerDraft();
  }

  private persistLocal(): void {
    const definition = this.definition();
    const responses = this.responses();
    if (!definition || !responses) return;
    const draft: LocalDraft = {
      savedAt: new Date().toISOString(),
      templateKey: this.templateId()
        ? (this.templates().find(item => item.id === this.templateId())?.idempotencyKey ?? this.parentKey)
        : this.parentKey,
      templateId: this.templateId(),
      parentKey: this.parentKey,
      source: this.source(),
      sessionDate: this.date(),
      definition,
      responses,
      mode: this.mode(),
      createKey: this.createKey,
    };
    localStorage.setItem(draftKey(this.date()), JSON.stringify(draft));
  }

  private readLocal(date: string): LocalDraft | null {
    const raw = localStorage.getItem(draftKey(date));
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as LocalDraft;
      if (!parsed || parsed.sessionDate !== date || !parsed.definition || !parsed.responses) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  private scheduleServerDraft(): void {
    if (this.submitted) return;
    if (this.draftTimer) clearTimeout(this.draftTimer);
    this.draftTimer = setTimeout(() => this.postLog('draft'), 800);
  }

  private logKey(): string {
    return `session:${this.parentKey}:${this.date()}`;
  }

  private postLog(status: 'draft' | 'submitted'): void {
    const definition = this.definition();
    const responses = this.responses();
    if (!definition || !responses) return;
    let parsed: TrainingResponses;
    try {
      parsed = parseResponses(definition, responses);
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Check the numbers');
      return;
    }
    this.http.post<{ log: ApiLog }>(`${environment.apiUrl}/api/system/training-logs`, {
      idempotencyKey: this.logKey(),
      templateKey: this.parentKey,
      templateId: this.templateId(),
      sessionDate: this.date(),
      status,
      definition,
      responses: parsed,
    }).subscribe({
      next: result => {
        this.submitted = result.log.status === 'submitted';
        this.exportText.set(result.log.plainText);
        this.status.set(result.log.status === 'submitted' ? 'Submitted' : 'Draft saved');
        this.error.set(null);
        const logs = this.logs().filter(item => item.id !== result.log.id);
        this.logs.set([result.log, ...logs]);
      },
      error: err => this.error.set(this.messageOf(err)),
    });
  }

  private rememberTemplate(template: ApiTemplate): void {
    const rest = this.templates().filter(item => item.id !== template.id);
    this.templates.set([...rest, template]);
    this.source.set('user');
    this.templateId.set(template.id);
    this.parentKey = template.lineageKey || template.idempotencyKey;
    this.selectionKey.set(`tpl:${template.id}`);
    const definition = parseDefinition(template.definition);
    this.definition.set(definition);
    const responses = this.responses();
    if (responses) this.responses.set(reconcileResponses(definition, responses));
  }

  private messageOf(err: unknown): string {
    const body = (err as { error?: { message?: string } })?.error;
    return body?.message ?? 'Could not save';
  }

  private wholeOrKeep(current: number | null, value: unknown, min: number, max: number): number | null {
    if (value == null || value === '') return null;
    const number = typeof value === 'number' ? value : Number(value);
    if (!Number.isInteger(number) || number < min || number > max) {
      this.error.set(`Enter a whole number from ${min} to ${max}`);
      return current;
    }
    this.error.set(null);
    return number;
  }

  private decimalOrKeep(current: number | null, value: unknown, min: number, max: number): number | null {
    if (value == null || value === '') return null;
    const number = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(number) || number < min || number > max) {
      this.error.set(`Enter a number from ${min} to ${max}`);
      return current;
    }
    if (Math.abs(number * 100 - Math.round(number * 100)) > 1e-6) {
      this.error.set('Use at most 2 decimal places');
      return current;
    }
    this.error.set(null);
    return number;
  }
}
