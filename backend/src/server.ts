import "dotenv/config";
import { app } from "./app.js";

import {resumePdfs} from "./modules/catalogue/pdfDraft.js";

void resumePdfs().catch(()=>console.error("Could not resume catalogue imports. Check database migrations."));
const port = process.env.PORT || 3000;

app.listen(port, () => {
  console.log(`Server running on http://localhost:${port}`);
});
