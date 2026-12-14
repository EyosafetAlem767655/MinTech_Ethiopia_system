-- Sales day labels back to YYYY-MM-DD (owner, 14 Dec 2026).
--
-- Every sale filed through the bot or the web Data Submitter wrote its
-- date_label as d/m/yyyy ("28/11/2026"), while the sales table, its filters and
-- the imported sales use YYYY-MM-DD ("2026-11-28"). New sales then sorted and
-- filtered wrongly beside the older ones. The save is fixed in the code; this
-- rewrites the labels already saved.
--
-- Only date_label changes, and only on rows not already YYYY-MM-DD. It is taken
-- from the row's own sale date (in Addis Ababa time). Nothing else is touched;
-- nothing is deleted. Safe to re-run: a second run changes 0 rows.

-- Before: how many labels are in the old form.
select count(*) as labels_to_fix
  from sales_invoices
 where date_label !~ '^\d{4}-\d{2}-\d{2}$';

update sales_invoices
   set date_label = to_char((date at time zone 'Africa/Addis_Ababa')::date, 'YYYY-MM-DD')
 where date_label !~ '^\d{4}-\d{2}-\d{2}$';

-- After: should be 0.
select count(*) as labels_still_wrong
  from sales_invoices
 where date_label !~ '^\d{4}-\d{2}-\d{2}$';
