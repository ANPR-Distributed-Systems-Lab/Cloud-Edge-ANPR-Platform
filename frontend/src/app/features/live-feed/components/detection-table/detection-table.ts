import { DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { DetectionResponse } from '../../../../api/generated/operations';

/** The detections of the live feed, newest first. Picking a plate asks for it on the map. */
@Component({
  selector: 'app-detection-table',
  imports: [DatePipe, DecimalPipe],
  templateUrl: './detection-table.html',
  styleUrl: './detection-table.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DetectionTable {
  readonly detections = input.required<DetectionResponse[]>();
  readonly selected = output<DetectionResponse>();
  readonly details = output<DetectionResponse>();
}
