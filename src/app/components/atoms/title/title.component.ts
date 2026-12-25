import { NgClass } from '@angular/common';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';

@Component({
  standalone: true,
  imports: [NgClass],
  selector: 'app-title',
  template: `
    <hgroup>
      <h2
        [id]="titleID()"
        [ngClass]="className()"
        class="title-section"
        [title]="name()"
      >
        <ng-content />&ngsp;<ng-content select=".title-accent" />
      </h2>
      <p class="sub-title">{{ sub() }}</p>
    </hgroup>
  `,
  styleUrls: ['./title.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TitleComponent {
  public name = input.required<string>();
  public titleID = input.required<string>();
  public sub = input<string>('');
  public className = input<string>('');
}
