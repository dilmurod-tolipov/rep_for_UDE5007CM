-- =============================================================================
-- Development seed data: catalogue categories and books.
--
-- Member and librarian accounts are seeded separately once password hashing is
-- in place, so that no plain-text or hand-written hash ever enters this file.
--
-- Re-running is safe: rows are matched on their natural keys.
-- =============================================================================

INSERT INTO categories (name, description) VALUES
  ('Computer Science', 'Programming, algorithms, networks and systems'),
  ('Mathematics',      'Pure and applied mathematics, statistics'),
  ('Fiction',          'Novels and short story collections'),
  ('History',          'World, regional and political history'),
  ('Business',         'Management, economics and entrepreneurship'),
  ('Science',          'Physics, biology, medicine and the natural world'),
  ('Poetry and Drama', 'Verse, plays and collected poems')
ON CONFLICT (name) DO NOTHING;

INSERT INTO books
  (title, author, isbn, category_id, published_year, total_copies, available_copies, cover_url, description)
VALUES
  ('Clean Code', 'Robert C. Martin', '9780132350884',
   (SELECT id FROM categories WHERE name = 'Computer Science'), 2008, 4, 4,
   '/img/covers/9780132350884.jpg',
   'A handbook of agile software craftsmanship, focused on writing readable code.'),

  ('Computer Networking: A Top-Down Approach', 'James F. Kurose', '9780133594140',
   (SELECT id FROM categories WHERE name = 'Computer Science'), 2016, 3, 3,
   '/img/covers/9780133594140.jpg',
   'Explains networking from the application layer downwards, including HTTP and DNS.'),

  ('Designing Data-Intensive Applications', 'Martin Kleppmann', '9781449373320',
   (SELECT id FROM categories WHERE name = 'Computer Science'), 2017, 2, 2,
   '/img/covers/9781449373320.jpg',
   'The ideas behind reliable, scalable and maintainable data systems.'),

  ('Introduction to Algorithms', 'Thomas H. Cormen', '9780262046305',
   (SELECT id FROM categories WHERE name = 'Computer Science'), 2022, 2, 2,
   '/img/covers/9780262046305.jpg',
   'Comprehensive reference covering algorithm design and analysis.'),

  ('Linear Algebra Done Right', 'Sheldon Axler', '9783319110790',
   (SELECT id FROM categories WHERE name = 'Mathematics'), 2015, 2, 2,
   '/img/covers/9783319110790.jpg',
   'Vector spaces and linear operators without determinants as a starting point.'),

  ('The Art of Statistics', 'David Spiegelhalter', '9780241398630',
   (SELECT id FROM categories WHERE name = 'Mathematics'), 2019, 3, 3,
   '/img/covers/9780241398630.jpg',
   'How to learn from data, and how statistics is misused in public debate.'),

  ('Nineteen Eighty-Four', 'George Orwell', '9780141036144',
   (SELECT id FROM categories WHERE name = 'Fiction'), 1949, 5, 5,
   '/img/covers/9780141036144.jpg',
   'A dystopian novel about surveillance, propaganda and the control of truth.'),

  ('The Remains of the Day', 'Kazuo Ishiguro', '9780571258246',
   (SELECT id FROM categories WHERE name = 'Fiction'), 1989, 2, 2,
   '/img/covers/9780571258246.jpg',
   'An English butler reflects on duty, dignity and a life of missed chances.'),

  ('Sapiens: A Brief History of Humankind', 'Yuval Noah Harari', '9780099590088',
   (SELECT id FROM categories WHERE name = 'History'), 2014, 4, 4,
   '/img/covers/9780099590088.jpg',
   'A survey of human history from the cognitive revolution onwards.'),

  ('The Silk Roads', 'Peter Frankopan', '9781408839997',
   (SELECT id FROM categories WHERE name = 'History'), 2015, 2, 2,
   '/img/covers/9781408839997.jpg',
   'A new history of the world told through the networks that connected it.'),

  ('Thinking, Fast and Slow', 'Daniel Kahneman', '9780141033570',
   (SELECT id FROM categories WHERE name = 'Business'), 2011, 3, 3,
   '/img/covers/9780141033570.jpg',
   'The two systems that drive the way we think, judge and decide.'),

  ('The Lean Startup', 'Eric Ries', '9780670921607',
   (SELECT id FROM categories WHERE name = 'Business'), 2011, 2, 2,
   '/img/covers/9780670921607.jpg',
   'Building a business through validated learning and rapid iteration.'),

  ('The Pragmatic Programmer', 'David Thomas and Andrew Hunt', '9780135957059',
   (SELECT id FROM categories WHERE name = 'Computer Science'), 2019, 3, 3,
   '/img/covers/9780135957059.jpg',
   'A practical guide to the craft of programming, from debugging to design.'),

  ('Refactoring', 'Martin Fowler', '9780134757599',
   (SELECT id FROM categories WHERE name = 'Computer Science'), 2018, 2, 2,
   '/img/covers/9780134757599.jpg',
   'Improving the design of existing code in small, safe, behaviour-preserving steps.'),

  ('Structure and Interpretation of Computer Programs', 'Harold Abelson', '9780262510875',
   (SELECT id FROM categories WHERE name = 'Computer Science'), 1996, 2, 2,
   '/img/covers/9780262510875.jpg',
   'A classic introduction to abstraction, recursion and the nature of computation.'),

  ('Godel, Escher, Bach', 'Douglas R. Hofstadter', '9780465026562',
   (SELECT id FROM categories WHERE name = 'Mathematics'), 1999, 2, 2,
   '/img/covers/9780465026562.jpg',
   'Self-reference and formal systems, through logic, art and music.'),

  ('The Signal and the Noise', 'Nate Silver', '9780141975658',
   (SELECT id FROM categories WHERE name = 'Mathematics'), 2013, 2, 2,
   '/img/covers/9780141975658.jpg',
   'Why so many predictions fail, and what separates a good forecast from a bad one.'),

  ('Beloved', 'Toni Morrison', '9780099760115',
   (SELECT id FROM categories WHERE name = 'Fiction'), 1987, 3, 3,
   '/img/covers/9780099760115.jpg',
   'A former slave is haunted by the daughter she lost, in post-war Ohio.'),

  ('Things Fall Apart', 'Chinua Achebe', '9780141186887',
   (SELECT id FROM categories WHERE name = 'Fiction'), 1958, 4, 4,
   '/img/covers/9780141186887.jpg',
   'A Nigerian village and its leader meet colonial rule, and neither survives it intact.'),

  ('Never Let Me Go', 'Kazuo Ishiguro', '9780571258093',
   (SELECT id FROM categories WHERE name = 'Fiction'), 2005, 2, 2,
   '/img/covers/9780571258093.jpg',
   'Three friends at an English boarding school learn what they were raised for.'),

  ('The Handmaid''s Tale', 'Margaret Atwood', '9780099740919',
   (SELECT id FROM categories WHERE name = 'Fiction'), 1985, 3, 3,
   '/img/covers/9780099740919.jpg',
   'A theocratic state reduces women to their fertility, told by one of them.'),

  ('Guns, Germs and Steel', 'Jared Diamond', '9780099302780',
   (SELECT id FROM categories WHERE name = 'History'), 1997, 2, 2,
   '/img/covers/9780099302780.jpg',
   'Why history unfolded so differently on different continents.'),

  ('SPQR', 'Mary Beard', '9781846683817',
   (SELECT id FROM categories WHERE name = 'History'), 2015, 2, 2,
   '/img/covers/9781846683817.jpg',
   'A history of ancient Rome that asks who counted as Roman, and why it mattered.'),

  ('The Innovator''s Dilemma', 'Clayton M. Christensen', '9781633691780',
   (SELECT id FROM categories WHERE name = 'Business'), 2016, 2, 2,
   '/img/covers/9781633691780.jpg',
   'Why well-run companies lose to technologies they could see coming.'),

  ('Good Strategy Bad Strategy', 'Richard Rumelt', '9781781256176',
   (SELECT id FROM categories WHERE name = 'Business'), 2017, 2, 2,
   '/img/covers/9781781256176.jpg',
   'The difference between a strategy and a list of ambitions.'),

  ('A Brief History of Time', 'Stephen Hawking', '9780857501004',
   (SELECT id FROM categories WHERE name = 'Science'), 2011, 3, 3,
   '/img/covers/9780857501004.jpg',
   'Cosmology for the general reader, from the big bang to black holes.'),

  ('The Selfish Gene', 'Richard Dawkins', '9780198788607',
   (SELECT id FROM categories WHERE name = 'Science'), 2016, 2, 2,
   '/img/covers/9780198788607.jpg',
   'Evolution seen from the point of view of the gene rather than the organism.'),

  ('Silent Spring', 'Rachel Carson', '9780618249060',
   (SELECT id FROM categories WHERE name = 'Science'), 2000, 2, 2,
   '/img/covers/9780618249060.jpg',
   'The book that began the modern environmental movement.'),

  ('The Immortal Life of Henrietta Lacks', 'Rebecca Skloot', '9781400052189',
   (SELECT id FROM categories WHERE name = 'Science'), 2010, 2, 2,
   '/img/covers/9781400052189.jpg',
   'The woman whose cells were taken without consent, and the family left behind.'),

  ('Hamlet', 'William Shakespeare', '9780141396507',
   (SELECT id FROM categories WHERE name = 'Poetry and Drama'), 2015, 4, 4,
   '/img/covers/9780141396507.jpg',
   'The prince of Denmark, his father''s ghost, and a revenge he cannot bring himself to take.'),

  ('Death of a Naturalist', 'Seamus Heaney', '9780571330461',
   (SELECT id FROM categories WHERE name = 'Poetry and Drama'), 2006, 2, 2,
   '/img/covers/9780571330461.jpg',
   'The first collection: childhood, farm work and the weight of the land.'),

  ('Ariel', 'Sylvia Plath', '9780571086269',
   (SELECT id FROM categories WHERE name = 'Poetry and Drama'), 2001, 2, 2,
   '/img/covers/9780571086269.jpg',
   'The late poems, written in the months before her death.')
ON CONFLICT (isbn) DO NOTHING;
