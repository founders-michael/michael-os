-- A beta programme names the features its members get early. Only a BETA row has any.
ALTER TABLE "FeatureFlag" ADD COLUMN "opensFeatures" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "FeatureFlag" ADD CONSTRAINT "FeatureFlag_opensFeatures_check" CHECK ("kind" = 'BETA' OR cardinality("opensFeatures") = 0);
