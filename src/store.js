const tables = {customers:'customers', riders:'riders', deliveries:'deliveries', payments:'payments', expenses:'expenses', inventory:'inventory', stockMovements:'stock_movements', notifications:'notifications'};
export async function atomic(pool, mutate, run){
  const client = await pool.connect();
  try {
    await client.query(mutate ? 'BEGIN' : 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const result = await client.query('SELECT settings FROM water_app.state WHERE singleton' + (mutate ? ' FOR UPDATE' : ''));
    if (!result.rows[0]) throw new Error('Run database migration first.');
    const state = {settings: result.rows[0].settings};
    for (const [key,table] of Object.entries(tables)){
      const {rows} = await client.query("SELECT data FROM water_app." + table + " ORDER BY COALESCE(data->>'createdAt',data->>'date','') DESC, id DESC");
      state[key] = rows.map(row => row.data);
    }
    const next = mutate ? structuredClone(state) : state;
    const value = await run(next);
    if (mutate){
      for (const [key,table] of Object.entries(tables)){
        const id = row => key === 'inventory' ? row.size : row.id;
        const before = new Map(state[key].map(row => [id(row),JSON.stringify(row)]));
        for (const row of next[key]){
          const serialized = JSON.stringify(row), k = id(row);
          if (before.get(k) !== serialized) await client.query('INSERT INTO water_app.'+table+'(id,data) VALUES($1,$2::jsonb) ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data',[k,serialized]);
        }
      }
      for (const [key,table] of Object.entries(tables).reverse()){
        const id = row => key === 'inventory' ? row.size : row.id;
        const after = new Set(next[key].map(id));
        for (const row of state[key]) if (!after.has(id(row))) await client.query('DELETE FROM water_app.'+table+' WHERE id=$1',[id(row)]);
      }
      if (JSON.stringify(state.settings) !== JSON.stringify(next.settings)) await client.query('UPDATE water_app.state SET settings=$1::jsonb WHERE singleton',[JSON.stringify(next.settings)]);
    }
    await client.query('COMMIT');
    return value;
  } catch (e) { await client.query('ROLLBACK').catch(()=>{}); throw e; }
  finally {client.release();}
}

