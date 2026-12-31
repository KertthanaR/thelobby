CREATE TABLE users(name text PRIMARY KEY, pass text NOT NULL, token text, profile jsonb NOT NULL DEFAULT '{}');
CREATE TABLE posts(id serial PRIMARY KEY, author text NOT NULL REFERENCES users, section text, body text, media jsonb NOT NULL DEFAULT '[]', video text, created timestamptz NOT NULL DEFAULT now());
CREATE TABLE comments(id serial PRIMARY KEY, post int NOT NULL REFERENCES posts ON DELETE CASCADE, author text NOT NULL, body text NOT NULL);
CREATE TABLE follows(who text, whom text, PRIMARY KEY(who,whom));
CREATE TABLE reports(post int, who text, reason text, PRIMARY KEY(post,who));
