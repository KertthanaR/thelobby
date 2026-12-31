CREATE TABLE notes(id serial PRIMARY KEY, post text NOT NULL, author text NOT NULL, kind text NOT NULL, body text NOT NULL DEFAULT '');
CREATE TABLE msgs(id serial PRIMARY KEY, sender text NOT NULL, recipient text NOT NULL, body text NOT NULL);
