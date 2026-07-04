ALTER TABLE "items" ADD COLUMN "ai_suggested_category_id" uuid;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "ai_suggested_unit_id" uuid;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_ai_suggested_category_id_categories_id_fk" FOREIGN KEY ("ai_suggested_category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_ai_suggested_unit_id_units_id_fk" FOREIGN KEY ("ai_suggested_unit_id") REFERENCES "public"."units"("id") ON DELETE no action ON UPDATE no action;