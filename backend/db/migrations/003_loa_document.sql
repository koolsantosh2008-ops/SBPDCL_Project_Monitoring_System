-- Projects are registered by IT Cell (Admin) from the Letter of Award.
-- The LOA copy is stored as a media document and linked here.
ALTER TABLE projects ADD COLUMN loa_media_id UUID REFERENCES media(id);
