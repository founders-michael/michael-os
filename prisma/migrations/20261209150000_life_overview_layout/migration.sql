-- Life overview (PR 2, Feature C): the widgets a person shows, in order. Empty shows every widget.
-- AlterTable
ALTER TABLE "UserProfile" ADD COLUMN "lifeDashboardWidgets" TEXT[] DEFAULT ARRAY[]::TEXT[];
