import { WICKET_KINDS, type WicketKind } from '@krikbuzz/shared';
import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { Innings } from './innings.entity.js';
import { Player } from './player.entity.js';

/** One delivery. Rows are only ever added: the score is worked out from them. */
@Entity({ name: 'balls' })
@Index('balls_innings_id_sequence_idx', ['inningsId', 'sequence'])
@Check('balls_sequence_positive', `sequence > 0`)
@Check('balls_over_number_not_negative', `over_number >= 0`)
@Check('balls_ball_in_over_range', `ball_in_over BETWEEN 1 AND 6`)
@Check(
  'balls_runs_not_negative',
  `runs_off_bat >= 0 AND wides >= 0 AND byes >= 0 AND leg_byes >= 0`,
)
@Check('balls_no_balls_range', `no_balls IN (0, 1)`)
@Check('balls_wide_has_no_other_runs', `wides = 0 OR runs_off_bat + no_balls + byes + leg_byes = 0`)
@Check(
  'balls_one_source_of_runs',
  `num_nonnulls(nullif(runs_off_bat, 0), nullif(byes, 0), nullif(leg_byes, 0)) <= 1`,
)
@Check('balls_batters_differ', `striker_id <> non_striker_id`)
@Check('balls_wicket_has_batter', `(wicket IS NULL) = (dismissed_player_id IS NULL)`)
@Check('balls_dismissed_was_batting', `dismissed_player_id IN (striker_id, non_striker_id)`)
@Check(
  'balls_fielder_needs_wicket',
  `fielder_id IS NULL OR (wicket IS NOT NULL AND wicket IN ('caught', 'stumped', 'run_out'))`,
)
@Check('balls_commentary_length', `char_length(commentary) BETWEEN 1 AND 500`)
export class Ball {
  @PrimaryColumn('text', { name: 'match_id', primaryKeyConstraintName: 'balls_pkey' })
  matchId!: string;

  /** Rises by one with every ball of the match, across all rounds and innings. */
  @PrimaryColumn('integer', { primaryKeyConstraintName: 'balls_pkey' })
  sequence!: number;

  @Column('uuid', { name: 'innings_id' })
  inningsId!: string;

  /** Joined on both columns, so a ball cannot point at an innings of another match. */
  @ManyToOne(() => Innings, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn([
    {
      name: 'innings_id',
      referencedColumnName: 'id',
      foreignKeyConstraintName: 'balls_innings_id_match_id_fkey',
    },
    {
      name: 'match_id',
      referencedColumnName: 'matchId',
      foreignKeyConstraintName: 'balls_innings_id_match_id_fkey',
    },
  ])
  innings?: Innings;

  @Column('smallint', { name: 'over_number' })
  overNumber!: number;

  @Column('smallint', { name: 'ball_in_over' })
  ballInOver!: number;

  @Column('uuid', { name: 'striker_id' })
  strikerId!: string;

  @ManyToOne(() => Player, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'striker_id', foreignKeyConstraintName: 'balls_striker_id_fkey' })
  striker?: Player;

  @Column('uuid', { name: 'non_striker_id' })
  nonStrikerId!: string;

  @ManyToOne(() => Player, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'non_striker_id', foreignKeyConstraintName: 'balls_non_striker_id_fkey' })
  nonStriker?: Player;

  @Column('uuid', { name: 'bowler_id' })
  bowlerId!: string;

  @ManyToOne(() => Player, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'bowler_id', foreignKeyConstraintName: 'balls_bowler_id_fkey' })
  bowler?: Player;

  @Column('smallint', { name: 'runs_off_bat', default: 0 })
  runsOffBat!: number;

  @Column('smallint', { default: 0 })
  wides!: number;

  @Column('smallint', { name: 'no_balls', default: 0 })
  noBalls!: number;

  @Column('smallint', { default: 0 })
  byes!: number;

  @Column('smallint', { name: 'leg_byes', default: 0 })
  legByes!: number;

  @Column('boolean', { default: false })
  boundary!: boolean;

  @Column('enum', { enum: [...WICKET_KINDS], enumName: 'wicket_kind', nullable: true })
  wicket!: WicketKind | null;

  @Column('uuid', { name: 'dismissed_player_id', nullable: true })
  dismissedPlayerId!: string | null;

  @ManyToOne(() => Player, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({
    name: 'dismissed_player_id',
    foreignKeyConstraintName: 'balls_dismissed_player_id_fkey',
  })
  dismissedPlayer?: Player | null;

  @Column('uuid', { name: 'fielder_id', nullable: true })
  fielderId!: string | null;

  @ManyToOne(() => Player, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'fielder_id', foreignKeyConstraintName: 'balls_fielder_id_fkey' })
  fielder?: Player | null;

  @Column('text', { nullable: true })
  commentary!: string | null;

  @Column('timestamptz', { name: 'bowled_at', default: () => 'now()' })
  bowledAt!: Date;
}
