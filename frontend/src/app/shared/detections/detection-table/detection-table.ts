import { DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { DetectionResponse } from '../../../api/generated/operations';

/** Detections in the order they are given. Picking a plate asks for it on the map. */
@Component({
  selector: 'app-detection-table',
  imports: [DatePipe, DecimalPipe],
  templateUrl: './detection-table.html',
  styleUrl: './detection-table.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DetectionTable {
  readonly detections = input.required<DetectionResponse[]>();
  /** Shows the date next to the time, for results from more than one day. */
  readonly showDate = input(false);
  readonly selected = output<DetectionResponse>();
  readonly details = output<DetectionResponse>();
}
