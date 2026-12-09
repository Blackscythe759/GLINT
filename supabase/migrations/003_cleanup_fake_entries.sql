-- Remove the known fake leaderboard entry.
-- Other historical rows are intentionally left untouched for owner confirmation.
-- Review them with the query at the bottom of this file before deleting anything.

delete from public.leaderboard
where upper(btrim(name)) = 'NOOB';

-- Optional audit: rows that deserve a manual look. This does not delete anything.
-- select name, floor, updated_at,
--        save->>'walletUpdatedAt' as wallet_updated,
--        save->>'shards' as shards,
--        save->>'totalShardsEarned' as total_earned,
--        save->>'shopCurrency' as cores
-- from public.leaderboard
-- where floor >= 190 or name in ('RAM','MANOJREDDY','JAYESH','SAI','SIDDI','CHINTHAN','KEERTHAN','KAUSHIK')
-- order by floor desc, name;
