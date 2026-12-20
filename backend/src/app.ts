import express from "express";
import { brandsRouter } from "./modules/catalogue/brands.routes.js";
import { brandColoursRouter } from "./modules/catalogue/colours.routes.js";
import { categoriesRouter } from "./modules/catalogue/categories.routes.js";
import { productsRouter } from "./modules/catalogue/products.routes.js";
import { imageFilesRouter, productImagesRouter } from "./modules/catalogue/images.routes.js";
import { godownsRouter } from "./modules/inventory/godowns.routes.js";
import { stockRouter } from "./modules/inventory/stock.routes.js";
import { dashboardRouter } from "./modules/dashboard/dashboard.routes.js";
import { variantsRouter } from "./modules/catalogue/variants.routes.js";
import { errorHandler } from "./middleware/errorHandler.js";
import cookieParser from "cookie-parser";
import { authRouter } from "./modules/auth/auth.routes.js";
import { requireAuth } from "./middleware/auth.js";
import { rolesRouter, usersRouter } from "./modules/auth/users.routes.js";
import { purchasesRouter } from "./modules/purchases/purchases.routes.js";
import { catalogueImportsRouter } from "./modules/catalogue/catalogueImports.routes.js";

export const app = express();

app.use(express.json());
app.use(cookieParser());

app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});


app.use("/api/auth", authRouter);
app.use("/api/brands", requireAuth, brandsRouter, brandColoursRouter);
app.use("/api/categories", requireAuth, categoriesRouter);
app.use("/api/products", requireAuth, productsRouter, productImagesRouter);
app.use("/api/catalogue-imports", requireAuth, catalogueImportsRouter);
app.use("/api/images", requireAuth, imageFilesRouter);
app.use("/api/variants", requireAuth, variantsRouter);
app.use("/api/godowns", requireAuth, godownsRouter);
app.use("/api/stock", requireAuth, stockRouter);
app.use("/api/purchases", requireAuth, purchasesRouter);
app.use("/api/dashboard", requireAuth, dashboardRouter);
app.use("/api/users", requireAuth, usersRouter);
app.use("/api/roles", requireAuth, rolesRouter);

app.use((_req, res) => {
  res.status(404).json({ error: "Route not found" });
});

app.use(errorHandler);
