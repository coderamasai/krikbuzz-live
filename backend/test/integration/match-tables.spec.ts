import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { DataSource } from 'typeorm';
import { createDataSourceOptions } from '../../src/database/data-source-options.js';
import { resetDemoMatch } from './test-app.js';
import { getTestDatabaseUrl } from './test-database.js';

type Row = Record<string, string | number | boolean | null>;

/** Writes with plain SQL, because these rules must hold without the API's help. */
describe('match tables', () => {
  let dataSource: DataSource;
  let home: string[];
  let away: string[];
  let inningsId: string;

  const insert = async (table: string, row: Row): Promise<Row> => {
    const columns = Object.keys(row);
    const [stored] = await dataSource.query<Row[]>(
      `INSERT INTO ${table} (${columns.join(', ')})
       VALUES (${columns.map((_, index) => `$${index + 1}`).join(', ')}) RETURNING *`,
      Object.values(row),
    );
    return stored!;
  };
  const insertBall = (values: Row = {}) =>
    insert('balls', {
      match_id: 'demo',
      sequence: 1,
      innings_id: inningsId,
      over_number: 0,
      ball_in_over: 1,
      striker_id: home[0]!,
      non_striker_id: home[1]!,
      bowler_id: away[10]!,
      ...values,
    });

  beforeAll(async () => {
    dataSource = new DataSource(
      createDataSourceOptions({ DATABASE_URL: getTestDatabaseUrl(), DATABASE_SSL: false }),
    );
    await dataSource.initialize();
    await dataSource.runMigrations();
    const squad = async (side: 'home' | 'away') => {
      const rows = await dataSource.query<{ id: string }[]>(
        `SELECT players.id FROM players JOIN matches ON team_id = ${side}_team_id
         WHERE matches.id = 'demo' ORDER BY batting_position`,
      );
      return rows.map(({ id }) => id);
    };
    home = await squad('home');
    away = await squad('away');
  });

  beforeEach(async () => {
    await resetDemoMatch(dataSource);
    const [team] = await dataSource.query<{ id: string }[]>(
      `SELECT home_team_id AS id FROM matches WHERE id = 'demo'`,
    );
    const innings = await insert('innings', {
      match_id: 'demo',
      round: 1,
      number: 1,
      batting_team_id: team!.id,
    });
    inningsId = String(innings['id']);
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  it('seeds two teams of eleven', () => {
    expect(home).toHaveLength(11);
    expect(away).toHaveLength(11);
  });

  it('stores a plain ball', async () => {
    expect(await insertBall()).toMatchObject({ sequence: 1, runs_off_bat: 0, wicket: null });
  });

  it('refuses a sequence number that the match has used already', async () => {
    await insertBall();

    await expect(insertBall({ ball_in_over: 2 })).rejects.toThrow('balls_pkey');
  });

  it.each<[string, () => Row, string]>([
    ['sequence number 0', () => ({ sequence: 0 }), 'balls_sequence_positive'],
    ['a seventh ball', () => ({ ball_in_over: 7 }), 'balls_ball_in_over_range'],
    ['negative runs', () => ({ byes: -1 }), 'balls_runs_not_negative'],
    ['two no-balls', () => ({ no_balls: 2 }), 'balls_no_balls_range'],
    ['a wide hit for one', () => ({ wides: 1, runs_off_bat: 1 }), 'balls_wide_has_no_other_runs'],
    ['byes and leg-byes', () => ({ byes: 1, leg_byes: 1 }), 'balls_one_source_of_runs'],
    ['one batter at both ends', () => ({ non_striker_id: home[0]! }), 'balls_batters_differ'],
    ['a wicket of nobody', () => ({ wicket: 'bowled' }), 'balls_wicket_has_batter'],
    [
      'a wicket of somebody who is not batting',
      () => ({ wicket: 'run_out', dismissed_player_id: home[5]! }),
      'balls_dismissed_was_batting',
    ],
    ['a fielder without a wicket', () => ({ fielder_id: away[0]! }), 'balls_fielder_needs_wicket'],
    [
      'an unknown player',
      () => ({ bowler_id: '00000000-0000-4000-8000-000000000000' }),
      'balls_bowler_id_fkey',
    ],
  ])('refuses %s', async (_case, values, constraint) => {
    await expect(insertBall(values())).rejects.toThrow(constraint);
  });

  it('refuses a ball whose innings belongs to another match', async () => {
    await dataSource.query(`
      INSERT INTO matches (id, format, competition, venue, home_team_id, away_team_id)
      SELECT 'other', format, competition, venue, home_team_id, away_team_id FROM matches
      WHERE id = 'demo'`);
    try {
      await expect(insertBall({ match_id: 'other' })).rejects.toThrow(
        'balls_innings_id_match_id_fkey',
      );
    } finally {
      await dataSource.query(`DELETE FROM matches WHERE id = 'other'`);
    }
  });

  it('refuses a second innings with the same number in a round', async () => {
    await expect(
      dataSource.query(`
        INSERT INTO innings (match_id, round, number, batting_team_id)
        SELECT match_id, round, number, batting_team_id FROM innings`),
    ).rejects.toThrow('innings_match_id_round_number_key');
  });

  it('refuses to delete a player or a team that has played', async () => {
    await insertBall();

    await expect(dataSource.query('DELETE FROM players WHERE id = $1', [home[0]])).rejects.toThrow(
      'balls_striker_id_fkey',
    );
    await expect(dataSource.query('DELETE FROM teams')).rejects.toThrow('fkey');
  });

  it('refuses a lease for a simulator that is stopped', async () => {
    await expect(
      dataSource.query(
        `UPDATE match_simulations SET lease_owner = gen_random_uuid(), lease_expires_at = now()`,
      ),
    ).rejects.toThrow('match_simulations_stopped_has_no_lease');
  });
});
