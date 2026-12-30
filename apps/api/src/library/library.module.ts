import { Module } from "@nestjs/common";
import { ArticlesController, FilesController } from "./library.controllers.js";
import { LibraryService } from "./library.service.js";

/** Phase 4: learning files (object storage) and the magazine articles CMS. */
@Module({
  controllers: [FilesController, ArticlesController],
  providers: [LibraryService],
  exports: [LibraryService],
})
export class LibraryModule {}
